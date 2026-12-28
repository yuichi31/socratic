"""One row per tree. Changes go through ``update``, which applies them to the stored version."""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Callable, TypeVar

from sqlalchemy import Engine
from sqlmodel import Session, select

from backend.db.models import SkillTreeRecord
from backend.skills.tree import SkillTree

T = TypeVar("T")


class TreeNotFound(KeyError):
    pass


class SkillTreeStore:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self._writing = threading.Lock()  # the whole tree is one value, so a read and its write belong together

    def list(self, user_id: str) -> list[SkillTree]:
        """The one worked on last comes first."""
        with Session(self.engine) as db:
            rows = db.exec(select(SkillTreeRecord).where(SkillTreeRecord.user_id == user_id)).all()
            return sorted((SkillTree.model_validate(r.data) for r in rows), key=lambda t: t.touched_at or t.created_at, reverse=True)

    def get(self, user_id: str, tree_id: str) -> SkillTree:
        with Session(self.engine) as db:
            row = db.get(SkillTreeRecord, (user_id, tree_id))
            if row is None:
                raise TreeNotFound(tree_id)
            return SkillTree.model_validate(row.data)

    def add(self, user_id: str, tree: SkillTree) -> None:
        with Session(self.engine) as db:
            db.add(SkillTreeRecord(user_id=user_id, tree_id=tree.tree_id, created_at=tree.created_at, data=tree.model_dump(mode="json")))
            db.commit()

    def update(self, user_id: str, tree_id: str, change: Callable[[SkillTree], T]) -> tuple[SkillTree, T]:
        with self._writing, Session(self.engine) as db:
            row = db.get(SkillTreeRecord, (user_id, tree_id))
            if row is None:
                raise TreeNotFound(tree_id)
            tree = SkillTree.model_validate(row.data)
            outcome = change(tree)
            tree.touched_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
            row.data = tree.model_dump(mode="json")
            db.add(row)
            db.commit()
            return tree, outcome

    def delete(self, user_id: str, tree_id: str) -> None:
        with Session(self.engine) as db:
            row = db.get(SkillTreeRecord, (user_id, tree_id))
            if row is None:
                raise TreeNotFound(tree_id)
            db.delete(row)
            db.commit()
