"""Read access to ingested slides (text from the DB, PNG from storage)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from backend.db.models import SlideRecord
from backend.storage.base import StorageBackend


@dataclass(frozen=True)
class Slide:
    index: int
    text: str
    image_key: str


class SlideStore:
    def __init__(self, engine: Engine, storage: StorageBackend) -> None:
        self.engine, self.storage = engine, storage

    def list(self, user_id: str, project_id: str) -> list[Slide]:
        with Session(self.engine) as db:
            rows = db.exec(
                select(SlideRecord)
                .where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)
                .order_by(SlideRecord.slide_index)
            ).all()
        return [Slide(r.slide_index, r.text_content, r.image_asset_key) for r in rows]

    def get(self, user_id: str, project_id: str, index: int) -> Optional[Slide]:
        with Session(self.engine) as db:
            row = db.get(SlideRecord, (user_id, project_id, index))
        return Slide(row.slide_index, row.text_content, row.image_asset_key) if row else None

    def png(self, slide: Slide) -> bytes:
        return self.storage.load_bytes(slide.image_key)
