"""Stored connections, and which topics have been looked at. A topic is looked at again when its concepts change."""

from __future__ import annotations

import hashlib
from typing import Sequence

from sqlalchemy import Engine
from sqlmodel import Session, or_, select

from backend.db.models import ConceptLinkRecord, LinkedTopicRecord
from backend.knowledge.graph import StoredLink, places_of
from backend.state.models import ProjectState


def fingerprint(project: ProjectState) -> str:
    names = "\n".join(sorted({p.name.lower() for p in places_of(project)}))
    return hashlib.sha256(names.encode()).hexdigest()[:16]


class KnowledgeStore:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def links(self, user_id: str) -> list[StoredLink]:
        with Session(self.engine) as db:
            rows = db.exec(select(ConceptLinkRecord).where(ConceptLinkRecord.user_id == user_id)).all()
            return [StoredLink(a_project=r.a_project, a_name=r.a_name, b_project=r.b_project, b_name=r.b_name, kind=r.kind,  # type: ignore[arg-type]
                               why=r.why) for r in rows]

    def pending(self, user_id: str, projects: Sequence[ProjectState]) -> list[ProjectState]:
        """Topics whose connections have not been looked for. The very first topic has nothing to connect to."""
        with Session(self.engine) as db:
            done = {r.project_id: r.fingerprint for r in db.exec(
                select(LinkedTopicRecord).where(LinkedTopicRecord.user_id == user_id)).all()}
        with_concepts = [p for p in projects if p.syllabus]
        return [p for p in with_concepts if done.get(p.project_id) != fingerprint(p)] if len(with_concepts) > 1 else []

    def save(self, user_id: str, project: ProjectState, links: Sequence[StoredLink]) -> None:
        with Session(self.engine) as db:
            known = {frozenset(((r.a_project, r.a_name), (r.b_project, r.b_name))) for r in db.exec(
                select(ConceptLinkRecord).where(ConceptLinkRecord.user_id == user_id)).all()}
            for link in links:
                ends = frozenset(((link.a_project, link.a_name), (link.b_project, link.b_name)))
                if ends not in known:
                    known.add(ends)
                    db.add(ConceptLinkRecord(user_id=user_id, **link.model_dump()))
            db.merge(LinkedTopicRecord(user_id=user_id, project_id=project.project_id, fingerprint=fingerprint(project)))
            db.commit()

    def forget(self, user_id: str, project_id: str) -> None:
        with Session(self.engine) as db:
            for row in db.exec(select(ConceptLinkRecord).where(
                    ConceptLinkRecord.user_id == user_id,
                    or_(ConceptLinkRecord.a_project == project_id, ConceptLinkRecord.b_project == project_id))).all():
                db.delete(row)
            row = db.get(LinkedTopicRecord, (user_id, project_id))
            if row is not None:
                db.delete(row)
            db.commit()
