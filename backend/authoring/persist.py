"""Saving a built deck or one rebuilt slide: PNGs, authored HTML, the PDF, the plan, and the DB rows.

The storage keys for a project's authored assets live here (``html_key``, ``plan_key``) next to
the writers, so the API's delete path and the writers can't drift apart. Everything that is
written is the caller's to commit: these functions only flush the session.
"""

from __future__ import annotations

import io
from datetime import datetime, timezone
from typing import Optional, Sequence

from PIL import Image
from sqlmodel import Session, select

from backend.authoring.pipeline import BuiltDeck, teaching_notes
from backend.authoring.plan import LecturePlan
from backend.authoring.quality import SlideQuality
from backend.authoring.slide_build import BuiltSlide
from backend.db.models import ProjectRecord, SlideQualityRecord, SlideRecord
from backend.ingestion.pdf import deck_key, slide_key
from backend.storage.base import StorageBackend

PDF_RESOLUTION_DPI = 144.0  # slides are 1600x900 px; this sizes the PDF page to a 16:9 screen


def html_key(user_id: str, project_id: str, index: int) -> str:
    return f"{user_id}/projects/{project_id}/slides/{index:04d}.html"


def plan_key(user_id: str, project_id: str) -> str:
    return f"{user_id}/projects/{project_id}/plan.json"


def extra_key(user_id: str, project_id: str, extra_id: str, suffix: str) -> str:
    """Storage key of an extra slide's PNG (``suffix`` "png") or authored HTML (``suffix`` "html")."""
    return f"{user_id}/projects/{project_id}/extras/{extra_id}.{suffix}"


def load_plan(storage: StorageBackend, user_id: str, project_id: str) -> Optional[LecturePlan]:
    """The saved lecture plan, or None for decks built before plans were kept and for uploads."""
    key = plan_key(user_id, project_id)
    if not storage.exists(key):
        return None
    return LecturePlan.model_validate_json(storage.load_bytes(key))


def write_deck_pdf(user_id: str, project_id: str, pngs: Sequence[bytes], storage: StorageBackend) -> None:
    images = [Image.open(io.BytesIO(png)).convert("RGB") for png in pngs]
    if not images:
        return
    pdf = io.BytesIO()
    images[0].save(pdf, format="PDF", resolution=PDF_RESOLUTION_DPI, save_all=True, append_images=images[1:])
    storage.save_bytes(deck_key(user_id, project_id), pdf.getvalue())


def quality_rows(db: Session, user_id: str, project_id: str) -> list[SlideQualityRecord]:
    return list(db.exec(
        select(SlideQualityRecord)
        .where(SlideQualityRecord.user_id == user_id, SlideQualityRecord.project_id == project_id)
        .order_by(SlideQualityRecord.slide_index)
    ).all())


def delete_quality_rows(db: Session, user_id: str, project_id: str) -> None:
    for row in quality_rows(db, user_id, project_id):
        db.delete(row)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _quality_row(user_id: str, project_id: str, quality: SlideQuality, generation_id: Optional[str],
                 created_at: str) -> SlideQualityRecord:
    return SlideQualityRecord(user_id=user_id, project_id=project_id, slide_index=quality.index,
                              generation_id=generation_id, created_at=created_at, data=quality.to_dict())


def save_deck(user_id: str, project_id: str, deck: BuiltDeck, storage: StorageBackend, db: Session,
              generation_id: Optional[str] = None) -> None:
    """Store PNGs, the authored HTML, the plan, a PDF of the deck, and the slide and quality rows."""
    for slide in deck.slides:
        storage.save_bytes(html_key(user_id, project_id, slide.index), slide.html.encode("utf-8"))
    write_deck_pdf(user_id, project_id, [slide.png for slide in deck.slides], storage)
    storage.save_bytes(plan_key(user_id, project_id), deck.plan.model_dump_json().encode("utf-8"))
    for row in db.exec(select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)).all():
        db.delete(row)
    delete_quality_rows(db, user_id, project_id)
    db.flush()
    created = _now()
    for slide in deck.slides:
        key = storage.save_bytes(slide_key(user_id, project_id, slide.index), slide.png)
        db.add(SlideRecord(user_id=user_id, project_id=project_id, slide_index=slide.index,
                           text_content=slide.text.strip(), image_asset_key=key,
                           teaching_notes=teaching_notes(deck.plan, slide)))
        db.add(_quality_row(user_id, project_id, slide.quality, generation_id, created))
    project = db.get(ProjectRecord, (user_id, project_id))
    if project is not None:
        project.deck_asset_key = deck_key(user_id, project_id)
        project.total_slides = len(deck.slides)
        db.add(project)
    db.flush()


def save_one_slide(user_id: str, project_id: str, plan: LecturePlan, slide: BuiltSlide, storage: StorageBackend,
                   db: Session, generation_id: Optional[str] = None) -> None:
    """Overwrite one slide's HTML, PNG, slide row and quality row, then rebuild the deck PDF from every PNG."""
    storage.save_bytes(html_key(user_id, project_id, slide.index), slide.html.encode("utf-8"))
    key = storage.save_bytes(slide_key(user_id, project_id, slide.index), slide.png)
    row = db.get(SlideRecord, (user_id, project_id, slide.index))
    if row is None:
        row = SlideRecord(user_id=user_id, project_id=project_id, slide_index=slide.index, image_asset_key=key)
    row.text_content = slide.text.strip()
    row.image_asset_key = key
    row.teaching_notes = teaching_notes(plan, slide)
    db.add(row)
    db.merge(_quality_row(user_id, project_id, slide.quality, generation_id, _now()))
    db.flush()
    rows = db.exec(
        select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)
        .order_by(SlideRecord.slide_index)
    ).all()
    write_deck_pdf(user_id, project_id, [storage.load_bytes(r.image_asset_key) for r in rows], storage)
