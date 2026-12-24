"""REST routes for generated slides: the quality record of a deck, and "Redo this slide".

Redo rebuilds one slide of the saved lecture plan in the background, through the same
generation tracker as building a deck. The slide's previous problems are passed to the author
so the new version takes a different composition, and the student's own words are passed along.
Decks built before plans were saved (and uploads) cannot be redone: the API says so with a 409.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlmodel import Session

from backend.api.projects import USER_ID, GenerationStarted, _generation_error, llm_problem, services
from backend.authoring.persist import load_plan, quality_rows, save_one_slide
from backend.authoring.pipeline import Progress, build_one_slide
from backend.authoring.plan import LecturePlan
from backend.authoring.quality import SlideQuality, deck_summary
from backend.authoring.render import RendererUnavailable
from backend.authoring.slide_build import BuiltSlide
from backend.db.models import SlideQualityRecord
from backend.services import Services
from backend.state.manager import ProjectNotFound
from backend.telemetry import tag

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)

MAX_REDO_REQUEST_CHARS = 500


class RedoSlideRequest(BaseModel):
    request: str = Field(default="", max_length=MAX_REDO_REQUEST_CHARS)


@router.get("/projects/{project_id}/quality")
def deck_quality(project_id: str, request: Request) -> dict:
    """Per-slide build records and their summary. Uploaded decks have none, so the summary is empty."""
    svc = services(request)
    try:
        svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    with Session(svc.engine) as db:
        slides = [row.data for row in quality_rows(db, USER_ID, project_id)]
    return {"summary": deck_summary(SlideQuality(**data) for data in slides), "slides": slides}


@router.post("/projects/{project_id}/slides/{index}/redo", response_model=GenerationStarted, status_code=202)
async def redo_slide(project_id: str, index: int, body: RedoSlideRequest, request: Request):
    svc = services(request)
    plan, avoid = await asyncio.to_thread(_prepare_redo, svc, project_id, index)
    problem = llm_problem(svc)
    if problem:
        raise HTTPException(503, problem)
    try:
        renderer = svc.slide_renderer()
    except RendererUnavailable as exc:
        raise HTTPException(503, str(exc))

    gen = svc.generations.start(kind="slide")
    generation_id = gen.generation_id
    request_text = body.request.strip()

    async def run() -> None:
        try:
            svc.generations.progress(generation_id, Progress("writing", 0, 1, "Redrawing slide"))
            with tag(project_id=project_id):
                async with renderer as r:
                    slide = await build_one_slide(svc.router, r, plan, index, avoid=avoid, request=request_text)
            svc.generations.progress(generation_id, Progress("saving", 1, 1, "Saving"))
            await asyncio.to_thread(_store_redone, svc, project_id, plan, slide, generation_id)
            svc.generations.finish(generation_id, project_id)
        except Exception as exc:  # reported to the UI through the generation status
            log.exception("slide redo %s failed", generation_id)
            svc.generations.fail(generation_id, _generation_error(exc))

    svc.generations.run(run())
    return GenerationStarted(generation_id=generation_id)


def _prepare_redo(svc: Services, project_id: str, index: int) -> tuple[LecturePlan, list[str]]:
    """The saved plan and the problems the slide's current version had. Raises 404 or 409.

    A slide that failed to build has no row yet, so the range is the project's slide count, not the rows.
    """
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    if not 0 <= index < project.total_slides:
        raise HTTPException(404, f"slide {index} is out of range")
    plan = load_plan(svc.storage, USER_ID, project_id)
    if plan is None:
        raise HTTPException(409, "Redo works for lectures built after this update")
    with Session(svc.engine) as db:
        row = db.get(SlideQualityRecord, (USER_ID, project_id, index))
    if row is None:  # never built, or built before quality records were kept: nothing to avoid
        return plan, []
    return plan, [*row.data.get("final_issues", []), *row.data.get("review_problems", [])]


def _store_redone(svc: Services, project_id: str, plan: LecturePlan, slide: BuiltSlide, generation_id: str) -> None:
    with Session(svc.engine) as db:
        save_one_slide(USER_ID, project_id, plan, slide, svc.storage, db, generation_id=generation_id)
        db.commit()
