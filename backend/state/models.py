"""Two-tier state.

ProjectState: persistent, keyed by (user_id, project_id), stored in the DB.
SessionState: ephemeral, keyed by session_id, held in memory for one sitting.
Turn and barge-in fields live only on SessionState.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field

from backend.curriculum.models import Assignment
from backend.llm.schemas import CanonicalMessage

Depth = Literal["intuition", "implementation", "math"]
MasteryStatus = Literal["not_started", "in_progress", "mastered"]
Assessment = Literal["correct", "partial", "incorrect", "no_idea"]

MAX_RECENT_TURNS = 8


class TutorMode(str, Enum):
    CALIBRATE = "CALIBRATE"
    EXPLAIN = "EXPLAIN"
    SOCRATIC_PROBE = "SOCRATIC_PROBE"
    WHITEBOARD_CRITIQUE = "WHITEBOARD_CRITIQUE"
    ASSIGNMENT_DEBRIEF = "ASSIGNMENT_DEBRIEF"


class SyllabusNode(BaseModel):
    chapter_id: str
    title: str
    slide_range: tuple[int, int]  # inclusive, 0-based slide indexes
    depth: Depth = "intuition"
    mastery_status: MasteryStatus = "not_started"
    summary: str = ""
    key_concepts: list[str] = Field(default_factory=list)  # also biases speech recognition


class Misconception(BaseModel):
    id: str
    chapter_id: str
    concept: str
    description: str
    status: Literal["open", "resolved"] = "open"
    logged_at_slide: Optional[int] = None


class CitationSource(BaseModel):
    title: str
    url: str


class Citation(BaseModel):
    """A web fact-check of a claim on a slide (``fact_check_slide``)."""

    slide_index: int
    claim: str
    verdict: Literal["supported", "outdated", "incorrect", "unclear"] = "unclear"
    note: str = ""  # the current, correct information, in a sentence or two
    sources: list[CitationSource] = Field(default_factory=list)
    checked_at: str = ""  # ISO-8601 UTC


class Diagram(BaseModel):
    """A diagram the Visual Worker drew and the vision check passed."""

    diagram_id: str
    slide_index: int
    title: str
    caption: str = ""
    format: Literal["mermaid", "svg"]
    source: str
    created_at: str = ""


class ProjectState(BaseModel):
    project_id: str
    user_id: str = "local"
    title: str = ""
    deck_asset_key: Optional[str] = None
    total_slides: int = 0
    last_slide_index: int = 0
    target_depth: Optional[Depth] = None
    syllabus: list[SyllabusNode] = Field(default_factory=list)
    misconceptions: list[Misconception] = Field(default_factory=list)
    notes_markdown: str = ""
    citations: list[Citation] = Field(default_factory=list)
    diagrams: list[Diagram] = Field(default_factory=list)
    assignments: list[Assignment] = Field(default_factory=list)
    rolling_summary: str = ""
    baseline: str = ""  # what the student said they already know (calibration)

    def chapter(self, chapter_id: str) -> Optional[SyllabusNode]:
        return next((c for c in self.syllabus if c.chapter_id == chapter_id), None)

    def chapter_for_slide(self, slide_index: int) -> Optional[SyllabusNode]:
        return next(
            (c for c in self.syllabus if c.slide_range[0] <= slide_index <= c.slide_range[1]),
            None,
        )

    @property
    def open_misconceptions(self) -> list[Misconception]:
        return [m for m in self.misconceptions if m.status == "open"]

    def assignment(self, assignment_id: str) -> Optional[Assignment]:
        return next((a for a in self.assignments if a.assignment_id == assignment_id), None)

    @property
    def calibrated(self) -> bool:
        return self.target_depth is not None

    @property
    def all_chapters_mastered(self) -> bool:
        return bool(self.syllabus) and all(c.mastery_status == "mastered" for c in self.syllabus)


# A turn record is a canonical message tagged with its turn_id.
TurnRecord = CanonicalMessage


class SessionState(BaseModel):
    session_id: str
    project_id: str
    user_id: str = "local"
    mode: TutorMode = TutorMode.CALIBRATE
    current_slide_index: int = 0
    active_chapter_id: Optional[str] = None
    probe_attempts: int = 0
    active_turn_id: Optional[str] = None
    last_whiteboard_hash: Optional[str] = None
    last_whiteboard_summary: Optional[str] = None
    pending_events: list[str] = Field(default_factory=list)
    recent_turns: list[TurnRecord] = Field(default_factory=list)
    debrief_assignment_id: Optional[str] = None  # set while in ASSIGNMENT_DEBRIEF
