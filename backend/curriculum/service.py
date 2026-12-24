"""CurriculumService: the I/O around the curriculum rules.

Loads slides, calls the generators and graders, stores sketch PNGs, transcribes
teach-back audio, and persists every change with ``StateManager.update_project``
so a live voice session and these calls never overwrite each other. The API
layer calls this; nothing here knows about HTTP.
"""

from __future__ import annotations

import base64
import binascii
import logging
from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, Field

from backend.curriculum import assignments as gen
from backend.curriculum.grading import grade_assignment
from backend.curriculum.models import Answer, Assignment
from backend.curriculum.review import cards_from_graded
from backend.curriculum.progress import (
    MASTERY_THRESHOLD,
    apply_calibration,
    chapter_mastery_evidence,
    existing_quick_check,
    existing_recap,
    record_concept_evidence,
    recap_span,
    record_misconception,
    resolve_misconception as mark_misconception_resolved,
    set_chapter_depth,
    update_mastery,
)
from backend.curriculum.syllabus import generate_syllabus
from backend.services import Services
from backend.state.models import Depth, ProjectState, SyllabusNode
from backend.telemetry import tag

log = logging.getLogger(__name__)

MAX_QUICK_CHECK_SPAN = 6  # slides one question can sensibly cover
EXAM_CHAPTER = "final_exam"  # chapter_id that exam misconceptions are filed under
MAX_SUBMISSION_IMAGE_BYTES = 10 * 1024 * 1024
MAX_SUBMISSION_AUDIO_BYTES = 25 * 1024 * 1024


class CurriculumError(ValueError):
    """A request that can't be done in the project's current state (maps to HTTP 409/404)."""


class InvalidSubmissionError(ValueError):
    """Malformed or oversized submission payload (maps to HTTP 422)."""


class ItemSubmission(BaseModel):
    text: str = ""
    blanks: dict[str, str] = Field(default_factory=dict)
    png: Optional[str] = None  # base64 PNG (whiteboard, teach_back)
    audio: Optional[str] = None  # base64 audio (teach_back)
    audio_mime: str = "audio/webm"
    choice: Optional[int] = None  # mcq: index of the chosen option


class Submission(BaseModel):
    answers: dict[str, ItemSubmission]


class CurriculumService:
    def __init__(self, services: Services, user_id: str = "local") -> None:
        self.s = services
        self.user_id = user_id

    def _project(self, project_id: str) -> ProjectState:
        return self.s.state.get_project(self.user_id, project_id)

    def _update(self, project_id: str, change):
        return self.s.state.update_project(self.user_id, project_id, change)

    # syllabus + calibration

    async def build_syllabus(self, project_id: str) -> list[SyllabusNode]:
        project = self._project(project_id)
        slides = self.s.slides.list(self.user_id, project_id)
        if not slides:
            raise CurriculumError("this deck has no slides to outline")
        with tag(project_id=project_id):
            nodes, brief = await generate_syllabus(
                self.s.router, project.title, slides, project.target_depth or "intuition"
            )

        def store(p: ProjectState) -> None:
            p.syllabus = nodes
            p.brief = brief

        updated, _ = self._update(project_id, store)
        try:
            from backend.authoring.export import sync_local_notes

            sync_local_notes(updated, self.s.storage, slides)
        except Exception:
            pass
        return nodes

    def calibrate(self, project_id: str, depth: Depth, baseline: str = "") -> ProjectState:
        project, _ = self._update(project_id, lambda p: apply_calibration(p, depth, baseline))
        return project

    def set_depth(self, project_id: str, chapter_id: str, depth: Depth) -> ProjectState:
        project, outcome = self._update(project_id, lambda p: set_chapter_depth(p, chapter_id, depth))
        if outcome["status"] == "error":
            raise CurriculumError(outcome["error"])
        return project

    def resolve_misconception(self, project_id: str, misconception_id: str, resolved: bool = True) -> ProjectState:
        project, outcome = self._update(project_id, lambda p: mark_misconception_resolved(p, misconception_id, resolved))
        if outcome["status"] == "not_found":
            raise CurriculumError(f"unknown misconception {misconception_id!r}")
        return project

    # assignments

    async def create_checkpoint(self, project_id: str, chapter_id: str) -> Assignment:
        project = self._project(project_id)
        chapter = project.chapter(chapter_id)
        if chapter is None:
            raise CurriculumError(f"unknown chapter {chapter_id!r}")
        slides = self.s.slides.list(self.user_id, project_id)
        with tag(project_id=project_id):
            assignment = await gen.generate_checkpoint(self.s.router, project, chapter, slides)
        self._update(project_id, lambda p: p.assignments.append(assignment))
        return assignment

    async def create_recap(self, project_id: str, slide_index: int) -> Assignment:
        """The recap quiz for the span of slides containing ``slide_index``. Idempotent: if one was
        already written for that span, it is returned instead of writing another."""
        project = self._project(project_id)
        found = recap_span(project, slide_index)
        if found is None:
            raise CurriculumError("build the outline first: recaps follow its chapters")
        chapter, first, last = found
        existing = existing_recap(project, chapter.chapter_id, first, last)
        if existing is not None:
            return existing
        slides = self.s.slides.list(self.user_id, project_id)
        with tag(project_id=project_id):
            assignment = await gen.generate_recap(self.s.router, project, chapter, slides, first, last)

        def store(p: ProjectState) -> Assignment:
            already = existing_recap(p, chapter.chapter_id, first, last)  # a concurrent request won
            if already is not None:
                return already
            p.assignments.append(assignment)
            return assignment

        _, stored = self._update(project_id, store)
        return stored

    async def create_quick_check(
        self, project_id: str, slide_index: int, since: int, kind: gen.QuickCheckKind = "mcq", fresh: bool = False
    ) -> Assignment:
        """One question on the slides taught since the last check (``since..slide_index``), kept inside the
        current chapter. Idempotent per span, so a reload shows the same card instead of paying for another.
        ``fresh``: the student asked for another question, so an answered one no longer counts."""
        project = self._project(project_id)
        if project.total_slides and not 0 <= slide_index < project.total_slides:
            raise CurriculumError(f"slide {slide_index} is out of range")
        chapter = project.chapter_for_slide(slide_index)
        earliest = max(chapter.slide_range[0] if chapter else 0, slide_index - MAX_QUICK_CHECK_SPAN + 1)
        first = min(max(since, earliest), slide_index)
        existing = existing_quick_check(project, first, slide_index, open_only=fresh)
        if existing is not None:
            return existing
        slides = self.s.slides.list(self.user_id, project_id)
        if not any(first <= s.index <= slide_index and s.text.strip() for s in slides):
            raise CurriculumError("there is no text on these slides to ask about")
        with tag(project_id=project_id):
            assignment = await gen.generate_quick_check(
                self.s.router, project, chapter, slides, first, slide_index, kind)

        def store(p: ProjectState) -> Assignment:
            already = existing_quick_check(p, first, slide_index, open_only=fresh)
            if already is not None:
                return already
            p.assignments.append(assignment)
            return assignment

        _, stored = self._update(project_id, store)
        return stored

    async def create_exam(self, project_id: str, force: bool = False) -> Assignment:
        project = self._project(project_id)
        if not project.syllabus:
            raise CurriculumError("generate the outline first")
        if not (force or project.all_chapters_mastered):
            raise CurriculumError("the final exam unlocks once every chapter is mastered")
        with tag(project_id=project_id):
            assignment = await gen.generate_exam(self.s.router, project)
        self._update(project_id, lambda p: p.assignments.append(assignment))
        return assignment

    async def submit(self, project_id: str, assignment_id: str, submission: Submission) -> Assignment:
        project = self._project(project_id)
        assignment = project.assignment(assignment_id)
        if assignment is None:
            raise CurriculumError(f"unknown assignment {assignment_id!r}")
        if assignment.status == "graded":
            raise CurriculumError("this assignment was already graded; start a new one")
        with tag(project_id=project_id):
            answers, images = await self._collect_answers(project, assignment, submission)
            depth = (project.chapter(assignment.chapter_id).depth if assignment.chapter_id and project.chapter(assignment.chapter_id)
                     else project.target_depth or "intuition")
            graded = await grade_assignment(self.s.router, assignment, answers, images, depth)

        def store(p: ProjectState) -> Assignment:
            stored = p.assignment(assignment_id)
            assert stored is not None
            if stored.status == "graded":
                raise CurriculumError("this assignment was already graded; start a new one")
            chapter_id = stored.chapter_id or EXAM_CHAPTER
            grades = []
            ch = p.chapter(stored.chapter_id) if stored.chapter_id else None
            for g in graded:
                if g.misconception:
                    logged = record_misconception(p, chapter_id, *g.misconception)
                    g.grade.misconception_id = logged["misconception_id"]
                    if stored.chapter_id:
                        about = stored.item(g.grade.item_id)
                        record_concept_evidence(p, stored.chapter_id, (about and about.concept) or g.misconception[0], g.grade.score)
                elif ch:
                    item = stored.item(g.grade.item_id)
                    if item:
                        matched = item.concept or next(
                            (kc for kc in ch.key_concepts if kc.lower() in item.prompt.lower()), None
                        )
                        if matched:
                            record_concept_evidence(p, stored.chapter_id, matched, g.grade.score, add=stored.kind != "quick_check")
                grades.append(g.grade)
            stored.answers, stored.grades = answers, grades
            stored.score = sum(g.score for g in grades) / len(grades)
            stored.status = "graded"
            stored.graded_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if stored.chapter_id:
                score = chapter_mastery_evidence(p, stored)
                if score is not None:
                    update_mastery(p, stored.chapter_id, score)
            return stored

        _, stored = self._update(project_id, store)
        self._add_miss_cards(project_id, stored)
        return stored

    def _add_miss_cards(self, project_id: str, assignment: Assignment) -> None:
        """Review cards for what the student missed. Card creation never fails the grading."""
        try:
            self.s.reviews.add_cards(self.user_id, cards_from_graded(project_id, assignment), datetime.now(timezone.utc))
        except Exception:
            log.exception("review cards for assignment %s were not created", assignment.assignment_id)

    async def _collect_answers(
        self, project: ProjectState, assignment: Assignment, submission: Submission
    ) -> tuple[dict[str, Answer], dict[str, bytes]]:
        answers: dict[str, Answer] = {}
        images: dict[str, bytes] = {}
        vocabulary = [k for c in project.syllabus for k in c.key_concepts]
        for item in assignment.items:
            given = submission.answers.get(item.id, ItemSubmission())
            answer = Answer(text=given.text, blanks=given.blanks, choice=given.choice)
            if given.png:
                png = _decode_payload(given.png, MAX_SUBMISSION_IMAGE_BYTES, "image")
                key = f"{self.user_id}/projects/{project.project_id}/assignments/{assignment.assignment_id}/{item.id}.png"
                answer.image_key = self.s.storage.save_bytes(key, png)
                images[item.id] = png
            if given.audio and item.kind == "teach_back":
                audio = _decode_payload(given.audio, MAX_SUBMISSION_AUDIO_BYTES, "audio")
                with tag(project_id=project.project_id, purpose="grading.teach_back_stt"):
                    transcript = await self.s.stt.transcribe(audio, given.audio_mime, custom_vocabulary=vocabulary or None)
                answer.transcript = transcript.text
            answers[item.id] = answer
        return answers, images


def _decode_payload(encoded: str, max_bytes: int, label: str) -> bytes:
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InvalidSubmissionError(f"invalid base64 {label} payload") from exc
    if len(data) > max_bytes:
        raise InvalidSubmissionError(f"{label} payload exceeds {max_bytes // (1024 * 1024)} MB limit")
    return data


def exam_passed(assignment: Assignment) -> bool:
    return assignment.kind == "final_exam" and assignment.status == "graded" and (assignment.score or 0) >= MASTERY_THRESHOLD
