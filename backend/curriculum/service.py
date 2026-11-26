"""CurriculumService: the I/O around the curriculum rules.

Loads slides, calls the generators and graders, stores sketch PNGs, transcribes
teach-back audio, and persists every change with ``StateManager.update_project``
so a live voice session and these calls never overwrite each other. The API
layer calls this; nothing here knows about HTTP.
"""

from __future__ import annotations

import base64
from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, Field

from backend.curriculum import assignments as gen
from backend.curriculum.grading import grade_assignment
from backend.curriculum.models import Answer, Assignment
from backend.curriculum.progress import (
    MASTERY_THRESHOLD,
    apply_calibration,
    record_misconception,
    set_chapter_depth,
    update_mastery,
)
from backend.curriculum.syllabus import generate_syllabus
from backend.services import Services
from backend.state.models import Depth, ProjectState, SyllabusNode

EXAM_CHAPTER = "final_exam"  # chapter_id that exam misconceptions are filed under


class CurriculumError(ValueError):
    """A request that can't be done in the project's current state (maps to HTTP 409/404)."""


class ItemSubmission(BaseModel):
    text: str = ""
    blanks: dict[str, str] = Field(default_factory=dict)
    png: Optional[str] = None  # base64 PNG (whiteboard, teach_back)
    audio: Optional[str] = None  # base64 audio (teach_back)
    audio_mime: str = "audio/webm"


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
        nodes = await generate_syllabus(self.s.router, project.title, slides, project.target_depth or "intuition")

        def store(p: ProjectState) -> None:
            p.syllabus = nodes

        self._update(project_id, store)
        return nodes

    def calibrate(self, project_id: str, depth: Depth, baseline: str = "") -> ProjectState:
        project, _ = self._update(project_id, lambda p: apply_calibration(p, depth, baseline))
        return project

    def set_depth(self, project_id: str, chapter_id: str, depth: Depth) -> ProjectState:
        project, outcome = self._update(project_id, lambda p: set_chapter_depth(p, chapter_id, depth))
        if outcome["status"] == "error":
            raise CurriculumError(outcome["error"])
        return project

    # assignments

    async def create_checkpoint(self, project_id: str, chapter_id: str) -> Assignment:
        project = self._project(project_id)
        chapter = project.chapter(chapter_id)
        if chapter is None:
            raise CurriculumError(f"unknown chapter {chapter_id!r}")
        slides = self.s.slides.list(self.user_id, project_id)
        assignment = await gen.generate_checkpoint(self.s.router, project, chapter, slides)
        self._update(project_id, lambda p: p.assignments.append(assignment))
        return assignment

    async def create_exam(self, project_id: str, force: bool = False) -> Assignment:
        project = self._project(project_id)
        if not project.syllabus:
            raise CurriculumError("generate the outline first")
        if not (force or project.all_chapters_mastered):
            raise CurriculumError("the final exam unlocks once every chapter is mastered")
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
        answers, images = await self._collect_answers(project, assignment, submission)
        depth = (project.chapter(assignment.chapter_id).depth if assignment.chapter_id and project.chapter(assignment.chapter_id)
                 else project.target_depth or "intuition")
        graded = await grade_assignment(self.s.router, assignment, answers, images, depth)

        def store(p: ProjectState) -> Assignment:
            stored = p.assignment(assignment_id)
            assert stored is not None
            chapter_id = stored.chapter_id or EXAM_CHAPTER
            grades = []
            for g in graded:
                if g.misconception:
                    logged = record_misconception(p, chapter_id, *g.misconception)
                    g.grade.misconception_id = logged["misconception_id"]
                grades.append(g.grade)
            stored.answers, stored.grades = answers, grades
            stored.score = sum(g.score for g in grades) / len(grades)
            stored.status = "graded"
            stored.graded_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if stored.chapter_id:
                update_mastery(p, stored.chapter_id, stored.score)
            return stored

        _, stored = self._update(project_id, store)
        return stored

    async def _collect_answers(
        self, project: ProjectState, assignment: Assignment, submission: Submission
    ) -> tuple[dict[str, Answer], dict[str, bytes]]:
        answers: dict[str, Answer] = {}
        images: dict[str, bytes] = {}
        vocabulary = [k for c in project.syllabus for k in c.key_concepts]
        for item in assignment.items:
            given = submission.answers.get(item.id, ItemSubmission())
            answer = Answer(text=given.text, blanks=given.blanks)
            if given.png:
                png = base64.b64decode(given.png, validate=True)
                key = f"{self.user_id}/projects/{project.project_id}/assignments/{assignment.assignment_id}/{item.id}.png"
                answer.image_key = self.s.storage.save_bytes(key, png)
                images[item.id] = png
            if given.audio and item.kind == "teach_back":
                audio = base64.b64decode(given.audio, validate=True)
                transcript = await self.s.stt.transcribe(audio, given.audio_mime, custom_vocabulary=vocabulary or None)
                answer.transcript = transcript.text
            answers[item.id] = answer
        return answers, images


def exam_passed(assignment: Assignment) -> bool:
    return assignment.kind == "final_exam" and assignment.status == "graded" and (assignment.score or 0) >= MASTERY_THRESHOLD
