"""Review cards: what they are built from, and where they are stored and scheduled.

Pure builders turn a lecture plan's check questions (``cards_from_plan``) and the
items a student missed in a graded assignment (``cards_from_graded``) into
``CardDraft``s. ``ReviewStore`` owns the ``review_cards`` table: it adds drafts
(deduped per project), serves the due queue and records each rating through the
pure scheduler in ``backend.curriculum.spaced``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Optional

from sqlalchemy import func
from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from backend.curriculum.models import BLANK, Assignment, AssignmentItem
from backend.curriculum.spaced import CardState, Rating, new_card_state, schedule
from backend.db.models import ReviewCardRecord

if TYPE_CHECKING:  # typing only: avoids an import cycle with the authoring package
    from backend.authoring.plan import LecturePlan
    from backend.state.models import SyllabusNode

SLIDE_CHECK = "slide_check"
ASSIGNMENT_MISS_SOURCE = {"recap": "recap_miss", "quick_check": "recap_miss", "checkpoint": "checkpoint_miss", "final_exam": "exam_miss"}
OPTION_LETTERS = "ABCDEFGHIJ"  # mcq takes at most 5 options; letters keep the card readable


@dataclass(frozen=True)
class CardDraft:
    project_id: str
    chapter_id: Optional[str]
    concept: str
    front: str
    back: str
    source: str
    source_ref: str  # dedupe key within the project


def iso(moment: datetime) -> str:
    """One ISO-8601 format for every stored time, so string comparison orders them correctly."""
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds")


# --- pure builders ---------------------------------------------------------------


def cards_from_plan(project_id: str, plan: "LecturePlan", syllabus: "list[SyllabusNode]") -> list[CardDraft]:
    """One card per planned slide that has both a check question and its expected answer."""
    drafts: list[CardDraft] = []
    for index, slide in enumerate(plan.slides):
        question, answer = slide.check_question.strip(), slide.check_answer.strip()
        if not question or not answer:
            continue
        node = next((n for n in syllabus if n.slide_range[0] <= index <= n.slide_range[1]), None)
        planned_chapter = plan.chapter_of(slide)
        concept = node.title if node else (planned_chapter.title if planned_chapter else "")
        # Context is the chapter, not the slide headline: the headline is the slide's claim and often gives the answer away.
        front = f"{concept}: {question}" if concept else question
        drafts.append(CardDraft(project_id, node.chapter_id if node else None, concept, front, answer,
                                SLIDE_CHECK, f"slide:{index}"))
    return drafts


def cards_from_graded(project_id: str, assignment: Assignment) -> list[CardDraft]:
    """One card per item the student did not get fully right, with the answer they should have given."""
    source = ASSIGNMENT_MISS_SOURCE[assignment.kind]
    drafts: list[CardDraft] = []
    for item, _answer, _grade in assignment.mistakes:
        front, back = _front(item), _back(item)
        if not front or not back:
            continue
        drafts.append(CardDraft(project_id, assignment.chapter_id, item.concept, front, back, source,
                                f"{assignment.assignment_id}:{item.id}"))
    return drafts


def _front(item: AssignmentItem) -> str:
    if item.kind == "mcq":
        options = "\n".join(f"{OPTION_LETTERS[i]}) {text}" for i, text in enumerate(item.options))
        return f"{item.prompt.strip()}\n{options}"
    if item.kind == "fill_blank":
        return "\n".join(part for part in (item.prompt.strip(), item.template.strip()) if part)
    return item.prompt.strip()


def _back(item: AssignmentItem) -> str:
    if item.kind == "mcq" and item.correct is not None:
        explanation = item.explanations[item.correct] if item.correct < len(item.explanations) else ""
        head = f"{OPTION_LETTERS[item.correct]}) {item.options[item.correct]}"
        return f"{head}\n{explanation}" if explanation else head
    if item.kind == "fill_blank":  # blanks are filled in the order they appear in the template
        answers = [blank.answer for blank in item.blanks]
        pieces = item.template.split(BLANK)
        return "".join(piece + (answers[i] if i < len(answers) else "") for i, piece in enumerate(pieces))
    return item.rubric.strip()


# --- storage ---------------------------------------------------------------------


def card_state(record: ReviewCardRecord) -> CardState:
    return CardState(
        due_at=datetime.fromisoformat(record.due_at),
        interval_days=record.interval_days,
        ease=record.ease,
        reps=record.reps,
        lapses=record.lapses,
    )


class ReviewStore:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def add_cards(self, user_id: str, drafts: list[CardDraft], now: datetime) -> int:
        """Store the drafts that are new for their project; returns how many were added."""
        added = 0
        with Session(self.engine) as db:
            for draft in drafts:
                existing = db.exec(
                    select(ReviewCardRecord.card_id).where(
                        ReviewCardRecord.user_id == user_id,
                        ReviewCardRecord.project_id == draft.project_id,
                        ReviewCardRecord.source_ref == draft.source_ref,
                    )
                ).first()
                if existing is not None:
                    continue
                state = new_card_state(now)
                db.add(ReviewCardRecord(
                    user_id=user_id, card_id=uuid.uuid4().hex, project_id=draft.project_id,
                    chapter_id=draft.chapter_id, concept=draft.concept, front=draft.front, back=draft.back,
                    source=draft.source, source_ref=draft.source_ref, created_at=iso(now),
                    due_at=iso(state.due_at), interval_days=state.interval_days, ease=state.ease,
                ))
                added += 1
            db.commit()
        return added

    def due(self, user_id: str, project_id: Optional[str], now: datetime, limit: int) -> list[ReviewCardRecord]:
        """Due, unsuspended cards, oldest due first."""
        with Session(self.engine) as db:
            stmt = self._due_query(user_id, project_id, now).order_by(ReviewCardRecord.due_at).limit(limit)
            return list(db.exec(stmt).all())

    def due_count(self, user_id: str, project_id: Optional[str], now: datetime) -> int:
        with Session(self.engine) as db:
            return int(db.exec(select(func.count()).select_from(self._due_query(user_id, project_id, now).subquery())).one())

    def counts_by_project(self, user_id: str, now: datetime) -> dict[str, int]:
        with Session(self.engine) as db:
            rows = db.exec(
                select(ReviewCardRecord.project_id, func.count())
                .where(*self._due_filters(user_id, None, now))
                .group_by(ReviewCardRecord.project_id)
            ).all()
            return {project_id: int(count) for project_id, count in rows}

    def all_for_project(self, user_id: str, project_id: str) -> list[ReviewCardRecord]:
        with Session(self.engine) as db:
            stmt = select(ReviewCardRecord).where(
                ReviewCardRecord.user_id == user_id, ReviewCardRecord.project_id == project_id
            ).order_by(ReviewCardRecord.created_at)
            return list(db.exec(stmt).all())

    def grade(self, user_id: str, card_id: str, rating: Rating, now: datetime) -> Optional[ReviewCardRecord]:
        """Apply one rating to a card; None when there is no such card."""
        with Session(self.engine) as db:
            record = db.get(ReviewCardRecord, (user_id, card_id))
            if record is None:
                return None
            state = schedule(card_state(record), rating, now)
            record.interval_days = state.interval_days
            record.ease = state.ease
            record.reps = state.reps
            record.lapses = state.lapses
            record.due_at = iso(state.due_at)
            record.last_reviewed_at = iso(now)
            db.add(record)
            db.commit()
            db.refresh(record)
            return record

    def delete_project(self, user_id: str, project_id: str) -> int:
        with Session(self.engine) as db:
            rows = db.exec(select(ReviewCardRecord).where(
                ReviewCardRecord.user_id == user_id, ReviewCardRecord.project_id == project_id
            )).all()
            for row in rows:
                db.delete(row)
            db.commit()
            return len(rows)

    @staticmethod
    def _due_filters(user_id: str, project_id: Optional[str], now: datetime) -> list:
        filters = [
            ReviewCardRecord.user_id == user_id,
            ReviewCardRecord.suspended == False,  # noqa: E712  (SQL comparison, not Python)
            ReviewCardRecord.due_at <= iso(now),
        ]
        if project_id is not None:
            filters.append(ReviewCardRecord.project_id == project_id)
        return filters

    def _due_query(self, user_id: str, project_id: Optional[str], now: datetime):
        return select(ReviewCardRecord).where(*self._due_filters(user_id, project_id, now))
