"""REST routes for extra slides: "Add a slide" from the viewer, and reading or removing one.

Making an extra runs in the background through the same generation tracker as a deck or a redo; the UI
polls ``GET /api/generations/{id}`` and then opens the new extra. The tutor's own ``make_slide`` tool makes
extras the same way (``backend/workers/extra_slide.py``). Extras need no saved plan: uploaded decks work too.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from backend.api.projects import USER_ID, GenerationStarted, _generation_error, llm_problem, services
from backend.authoring.extras import MAX_EXTRA_REQUEST_CHARS, MIN_EXTRA_REQUEST_CHARS
from backend.authoring.extra_slides import create_extra_slide
from backend.authoring.persist import extra_key
from backend.authoring.pipeline import Progress
from backend.authoring.render import RendererUnavailable
from backend.curriculum.progress import remove_extra_slide
from backend.services import Services
from backend.state.manager import ProjectNotFound
from backend.state.models import ExtraSlide
from backend.telemetry import tag

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)


class ExtraSlideRequest(BaseModel):
    after_index: int = Field(ge=0, description="0-based index of the deck slide the extra follows")
    request: str = Field(min_length=MIN_EXTRA_REQUEST_CHARS, max_length=MAX_EXTRA_REQUEST_CHARS)


def _find(svc: Services, project_id: str, extra_id: str) -> ExtraSlide:
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    extra = next((e for e in project.extra_slides if e.extra_id == extra_id), None)
    if extra is None:
        raise HTTPException(404, f"no extra slide {extra_id!r}")
    return extra


def _prepare(svc: Services, project_id: str, after_index: int) -> None:
    """The project and the deck slide the extra follows must exist. Raises 404."""
    try:
        svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    if svc.slides.get(USER_ID, project_id, after_index) is None:
        raise HTTPException(404, f"slide {after_index} is out of range")


@router.post("/projects/{project_id}/extras", response_model=GenerationStarted, status_code=202)
async def make_extra(project_id: str, body: ExtraSlideRequest, request: Request):
    svc = services(request)
    await asyncio.to_thread(_prepare, svc, project_id, body.after_index)
    problem = llm_problem(svc)
    if problem:
        raise HTTPException(503, problem)
    try:
        renderer = svc.slide_renderer()
    except RendererUnavailable as exc:
        raise HTTPException(503, str(exc))

    gen = svc.generations.start(kind="extra")
    generation_id = gen.generation_id
    request_text = body.request.strip()

    async def run() -> None:
        try:
            svc.generations.progress(generation_id, Progress("writing", 0, 1, "Drawing the extra slide"))
            with tag(project_id=project_id):
                async with renderer as r:
                    await create_extra_slide(svc, USER_ID, project_id, body.after_index, request_text, r)
            svc.generations.finish(generation_id, project_id)
        except Exception as exc:  # reported to the UI through the generation status
            log.exception("extra slide %s failed", generation_id)
            svc.generations.fail(generation_id, _generation_error(exc))

    svc.generations.run(run())
    return GenerationStarted(generation_id=generation_id)


@router.get("/projects/{project_id}/extras/{extra_id}.png")
def extra_png(project_id: str, extra_id: str, request: Request):
    svc = services(request)
    extra = _find(svc, project_id, extra_id)
    return Response(svc.storage.load_bytes(extra.image_key), media_type="image/png",
                    headers={"Cache-Control": "max-age=3600"})


@router.get("/projects/{project_id}/extras/{extra_id}.json")
def extra_spec(project_id: str, extra_id: str, request: Request):
    """What the live extra slide is drawn from. 404 for those made before slides were live."""
    svc = services(request)
    _find(svc, project_id, extra_id)
    key = extra_key(USER_ID, project_id, extra_id, "json")
    if not svc.storage.exists(key):
        raise HTTPException(404, "this slide is a picture")
    return Response(svc.storage.load_bytes(key), media_type="application/json")


@router.get("/projects/{project_id}/extras/{extra_id}.html")
def extra_html(project_id: str, extra_id: str, request: Request):
    svc = services(request)
    extra = _find(svc, project_id, extra_id)
    return Response(svc.storage.load_bytes(extra.html_key), media_type="text/html; charset=utf-8",
                    headers={"Cache-Control": "max-age=3600",
                             "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"})


@router.delete("/projects/{project_id}/extras/{extra_id}", status_code=204)
def delete_extra(project_id: str, extra_id: str, request: Request):
    svc = services(request)
    try:
        _, removed = svc.state.update_project(USER_ID, project_id, lambda p: remove_extra_slide(p, extra_id))
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    if removed is None:
        raise HTTPException(404, f"no extra slide {extra_id!r}")
    svc.storage.delete(removed.image_key)
    svc.storage.delete(removed.html_key)
    svc.storage.delete(extra_key(USER_ID, project_id, removed.extra_id, "json"))
    return Response(status_code=204)
