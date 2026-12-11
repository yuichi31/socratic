"""REST routes for spaced review: the due queue, grading a card, the due summary and the Anki export.

Thin, like the other routers: validates input, calls ``ReviewStore`` and the
pure scheduler, and shapes the response. Review cards are practice, not graded
assessments, so a card's back is sent to the browser for the student to reveal.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel

from backend.api.projects import USER_ID, services
from backend.authoring.export import safe_download_filename
from backend.curriculum.anki import anki_tsv
from backend.curriculum.review import card_state
from backend.curriculum.spaced import Rating, preview
from backend.db.models import ReviewCardRecord
from backend.services import Services
from backend.state.manager import ProjectNotFound

router = APIRouter(prefix="/api")

DEFAULT_DUE_LIMIT = 20
MAX_DUE_LIMIT = 100


class GradeRequest(BaseModel):
    rating: Rating  # anything else is a 422 from FastAPI


class ReviewCardOut(BaseModel):
    card_id: str
    project_id: str
    project_title: str
    chapter_id: Optional[str] = None
    concept: str
    front: str
    back: str
    source: str
    previews: dict[str, str]  # what each rating button will show, e.g. {"good": "3d"}
    due_at: str
    interval_days: float
    ease: float
    reps: int
    lapses: int


class DueOut(BaseModel):
    cards: list[ReviewCardOut]
    due_count: int  # every card due for this filter, not only the ones in ``cards``


class SummaryOut(BaseModel):
    due_total: int
    by_project: dict[str, int]


def _titles(svc: Services) -> dict[str, str]:
    return {p.project_id: p.title for p in svc.state.list_projects(USER_ID)}


def _card_out(record: ReviewCardRecord, titles: dict[str, str], now: datetime) -> ReviewCardOut:
    state = card_state(record)
    return ReviewCardOut(
        card_id=record.card_id,
        project_id=record.project_id,
        project_title=titles.get(record.project_id, ""),
        chapter_id=record.chapter_id,
        concept=record.concept,
        front=record.front,
        back=record.back,
        source=record.source,
        previews=preview(state, now),
        due_at=record.due_at,
        interval_days=record.interval_days,
        ease=record.ease,
        reps=record.reps,
        lapses=record.lapses,
    )


@router.get("/review/due", response_model=DueOut)
def review_due(
    request: Request,
    project_id: Optional[str] = None,
    limit: int = Query(DEFAULT_DUE_LIMIT, ge=1, le=MAX_DUE_LIMIT),
):
    svc = services(request)
    now = datetime.now(timezone.utc)
    titles = _titles(svc)
    project_id = project_id or None
    if project_id is not None and project_id not in titles:
        raise HTTPException(404, f"no project {project_id!r}")
    records = svc.reviews.due(USER_ID, project_id, now, limit)
    return DueOut(
        cards=[_card_out(r, titles, now) for r in records],
        due_count=svc.reviews.due_count(USER_ID, project_id, now),
    )


@router.post("/review/cards/{card_id}/grade", response_model=ReviewCardOut)
def grade_card(card_id: str, body: GradeRequest, request: Request):
    svc = services(request)
    now = datetime.now(timezone.utc)
    record = svc.reviews.grade(USER_ID, card_id, body.rating, now)
    if record is None:
        raise HTTPException(404, f"no review card {card_id!r}")
    return _card_out(record, _titles(svc), now)


@router.get("/review/summary", response_model=SummaryOut)
def review_summary(request: Request):
    counts = services(request).reviews.counts_by_project(USER_ID, datetime.now(timezone.utc))
    return SummaryOut(due_total=sum(counts.values()), by_project=counts)


@router.get("/projects/{project_id}/export/anki.tsv")
def export_anki(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    fname = safe_download_filename(project.title, project_id, "-anki.tsv")
    return Response(
        anki_tsv(svc.reviews.all_for_project(USER_ID, project_id)),
        media_type="text/tab-separated-values; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
