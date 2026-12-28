"""Folders for topics and skill trees. One level, and a thing is in at most one of them, so there is only ever one place
to look. A folder knows nothing about what is in it but the ids; ids of deleted things are left out when it is read."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Iterable, Optional, Sequence

from pydantic import BaseModel, Field
from sqlalchemy import Engine
from sqlmodel import Session, select

from backend.db.models import FolderItemRecord, FolderRecord
from backend.knowledge.names import same_concept

COLORS = 6  # the interface has this many folder colours
MAX_NAME_CHARS = 40


class Folder(BaseModel):
    folder_id: str
    name: str
    color: int = 0
    items: list[str] = Field(default_factory=list)  # project and tree ids, latest first


class FolderNotFound(KeyError):
    pass


class FolderExists(ValueError):
    pass


def clean_name(name: str) -> str:
    return " ".join(name.split())[:MAX_NAME_CHARS].strip()


def same_folder(a: str, b: str) -> bool:
    """"Maths" and "maths" are one folder; so are "Finance" and "finances"."""
    return clean_name(a).lower() == clean_name(b).lower() or same_concept(a, b)


class FolderStore:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def list(self, user_id: str, existing: Optional[Iterable[str]] = None) -> list[Folder]:
        """In the order they were made. ``existing``: the ids there still are."""
        there = None if existing is None else set(existing)
        with Session(self.engine) as db:
            folders = db.exec(select(FolderRecord).where(FolderRecord.user_id == user_id)).all()
            items = db.exec(select(FolderItemRecord).where(FolderItemRecord.user_id == user_id)).all()
            kept = sorted((i for i in items if there is None or i.item_id in there), key=lambda i: i.added_at, reverse=True)
            return [Folder(folder_id=f.folder_id, name=f.name, color=f.color, items=[i.item_id for i in kept if i.folder_id == f.folder_id])
                    for f in sorted(folders, key=lambda f: (f.created_at, f.name))]

    def of(self, user_id: str, item_id: str) -> Optional[str]:
        with Session(self.engine) as db:
            row = db.get(FolderItemRecord, (user_id, item_id))
            return row.folder_id if row else None

    def create(self, user_id: str, name: str, color: Optional[int] = None) -> Folder:
        name = clean_name(name)
        now = self.list(user_id)
        twin = next((f for f in now if f.name.lower() == name.lower()), None)
        if twin is not None:
            raise FolderExists(f"There is already a folder called {twin.name}.")
        if color is None:  # the one used least, so folders can be told apart
            used = [f.color for f in now]
            color = min(range(COLORS), key=lambda c: (used.count(c), c))
        made = Folder(folder_id=f"fld_{uuid.uuid4().hex[:8]}", name=name, color=color % COLORS)
        with Session(self.engine) as db:
            db.add(FolderRecord(user_id=user_id, folder_id=made.folder_id, name=made.name, color=made.color, created_at=_now()))
            db.commit()
        return made

    def change(self, user_id: str, folder_id: str, *, name: Optional[str] = None, color: Optional[int] = None) -> None:
        others = [f for f in self.list(user_id) if f.folder_id != folder_id]
        with Session(self.engine) as db:
            row = db.get(FolderRecord, (user_id, folder_id))
            if row is None:
                raise FolderNotFound(folder_id)
            if name is not None:
                row.name = clean_name(name)
                if any(f.name.lower() == row.name.lower() for f in others):
                    raise FolderExists(f"There is already a folder called {row.name}.")
            if color is not None:
                row.color = color % COLORS
            db.add(row)
            db.commit()

    def delete(self, user_id: str, folder_id: str) -> None:
        """The folder only: what was in it is loose again."""
        with Session(self.engine) as db:
            row = db.get(FolderRecord, (user_id, folder_id))
            if row is None:
                raise FolderNotFound(folder_id)
            for item in db.exec(select(FolderItemRecord).where(FolderItemRecord.user_id == user_id, FolderItemRecord.folder_id == folder_id)).all():
                db.delete(item)
            db.delete(row)
            db.commit()

    def move(self, user_id: str, item_ids: Sequence[str], folder_id: Optional[str]) -> None:
        """``folder_id`` None: out of any folder."""
        with Session(self.engine) as db:
            if folder_id is not None and db.get(FolderRecord, (user_id, folder_id)) is None:
                raise FolderNotFound(folder_id)
            at = _now()
            for item_id in dict.fromkeys(item_ids):
                row = db.get(FolderItemRecord, (user_id, item_id))
                if folder_id is None:
                    if row is not None:
                        db.delete(row)
                elif row is None or row.folder_id != folder_id:
                    db.merge(FolderItemRecord(user_id=user_id, item_id=item_id, folder_id=folder_id, added_at=at))
            db.commit()

    def forget(self, user_id: str, item_id: str) -> None:
        self.move(user_id, [item_id], None)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
