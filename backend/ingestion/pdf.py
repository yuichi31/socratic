"""PDF ingestion with pypdfium2 (Apache-2.0/BSD): one PNG + text per page.

pypdfium2 is imported only inside backend/ingestion/.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Sequence

import pypdfium2 as pdfium
from sqlmodel import Session, select

from backend.db.models import ProjectRecord, SlideRecord
from backend.storage.base import StorageBackend

DEFAULT_SCALE = 2.0  # 144 dpi; enough for slide text to stay legible to a vision model


class IngestionError(ValueError):
    pass


@dataclass(frozen=True)
class IngestedSlide:
    slide_index: int
    text_content: str
    image_asset_key: str


def deck_key(user_id: str, project_id: str) -> str:
    return f"{user_id}/projects/{project_id}/deck.pdf"


def slide_key(user_id: str, project_id: str, index: int) -> str:
    return f"{user_id}/projects/{project_id}/slides/{index:04d}.png"


def _normalise(text: str) -> str:
    lines = (line.rstrip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"))
    return "\n".join(lines).strip()


def merge_pdfs(blobs: Sequence[bytes]) -> bytes:
    """Validate one or more PDF blobs and merge them sequentially into a single PDF."""
    if not blobs:
        raise IngestionError("upload at least one PDF")
    if len(blobs) == 1:
        try:
            doc = pdfium.PdfDocument(blobs[0])
        except pdfium.PdfiumError as exc:
            raise IngestionError(f"not a readable PDF: {exc}") from exc
        try:
            if len(doc) == 0:
                raise IngestionError("PDF has no pages")
        finally:
            doc.close()
        return blobs[0]

    merged = pdfium.PdfDocument.new()
    try:
        for blob in blobs:
            try:
                src = pdfium.PdfDocument(blob)
            except pdfium.PdfiumError as exc:
                raise IngestionError(f"not a readable PDF: {exc}") from exc
            try:
                if len(src) == 0:
                    raise IngestionError("PDF has no pages")
                merged.import_pages(src)
            finally:
                src.close()
        out = io.BytesIO()
        merged.save(out)
        return out.getvalue()
    finally:
        merged.close()


def ingest_pdf(
    user_id: str,
    project_id: str,
    pdf_bytes: bytes,
    storage: StorageBackend,
    db_session: Session,
    *,
    scale: float = DEFAULT_SCALE,
) -> list[IngestedSlide]:
    """Render every page to PNG, extract its text, and record both.

    Re-ingesting the same project replaces its slides. If a ProjectRecord
    exists, its ``deck_asset_key`` and ``total_slides`` are updated. The
    caller owns the transaction: this function flushes but does not commit.
    """
    try:
        pdf = pdfium.PdfDocument(pdf_bytes)
    except pdfium.PdfiumError as exc:
        raise IngestionError(f"not a readable PDF: {exc}") from exc
    if len(pdf) == 0:
        pdf.close()
        raise IngestionError("PDF has no pages")

    slides: list[IngestedSlide] = []
    try:
        storage.save_bytes(deck_key(user_id, project_id), pdf_bytes)
        for index in range(len(pdf)):
            page = pdf[index]
            try:
                textpage = page.get_textpage()
                try:
                    text = _normalise(textpage.get_text_range())
                finally:
                    textpage.close()
                bitmap = page.render(scale=scale)
                try:
                    buffer = io.BytesIO()
                    bitmap.to_pil().save(buffer, format="PNG")
                finally:
                    bitmap.close()
            finally:
                page.close()
            key = storage.save_bytes(slide_key(user_id, project_id, index), buffer.getvalue())
            slides.append(IngestedSlide(index, text, key))
    finally:
        pdf.close()

    stale = db_session.exec(
        select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)
    ).all()
    for row in stale:
        db_session.delete(row)
    db_session.flush()
    for s in slides:
        db_session.add(
            SlideRecord(
                user_id=user_id,
                project_id=project_id,
                slide_index=s.slide_index,
                text_content=s.text_content,
                image_asset_key=s.image_asset_key,
            )
        )
    project = db_session.get(ProjectRecord, (user_id, project_id))
    if project is not None:
        project.deck_asset_key = deck_key(user_id, project_id)
        project.total_slides = len(slides)
        db_session.add(project)
    db_session.flush()
    return slides
