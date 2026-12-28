"""Two-tier state.

ProjectState: persistent, keyed by (user_id, project_id), stored in the DB.
SessionState: ephemeral, keyed by session_id, held in memory for one sitting.
Turn and barge-in fields live only on SessionState.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from backend.curriculum.models import Assignment
from backend.llm.schemas import CanonicalMessage

Depth = Literal["intuition", "implementation", "math"]
MasteryStatus = Literal["not_started", "in_progress", "mastered"]
Assessment = Literal["correct", "partial", "incorrect", "no_idea"]  # what an answer can be; shown to the student
AnnotationKind = Literal["circle", "box", "highlight", "arrow", "callout", "spotlight"]
AnnotationColor = Literal["teal", "red", "amber", "blue"]
NotesMode = Literal["auto", "manual"]
HelpKind = Literal["hint", "explain"]
TurnIntent = Literal["hint", "explain", "guess"]  # a turn that is not an answer: help, or a curve drawn before seeing it

MAX_ABOUT_CHARS = 600

MAX_RECENT_TURNS = 8


class TutorMode(str, Enum):
    CALIBRATE = "CALIBRATE"
    EXPLAIN = "EXPLAIN"
    SOCRATIC_PROBE = "SOCRATIC_PROBE"
    WHITEBOARD_CRITIQUE = "WHITEBOARD_CRITIQUE"
    ASSIGNMENT_DEBRIEF = "ASSIGNMENT_DEBRIEF"
    PUPIL = "PUPIL"  # seats swapped: the student teaches (agents/pupil.py)


class ConceptMastery(BaseModel):
    concept_id: str
    name: str
    score: int = Field(default=0, ge=0, le=100)
    attempts: int = 0
    correct: int = 0
    last_assessed_at: Optional[str] = None


class SlideAnnotation(BaseModel):
    annotation_id: str
    slide_index: int = Field(ge=0)
    kind: AnnotationKind
    x: float = Field(ge=0, le=1000)
    y: float = Field(ge=0, le=1000)
    x2: Optional[float] = Field(default=None, ge=0, le=1000)
    y2: Optional[float] = Field(default=None, ge=0, le=1000)
    label: str = ""
    color: AnnotationColor = "red"
    clear_previous: bool = False


class ReadinessSummary(BaseModel):
    readiness_score: int = Field(default=0, ge=0, le=100)
    chapters_mastered: int = 0
    chapters_total: int = 0
    concepts_total: int = 0
    concepts_mastered: int = 0
    concepts_developing: int = 0
    concepts_weak: int = 0
    open_misconceptions: int = 0
    resolved_misconceptions: int = 0
    recommended_action: str = ""


class SyllabusNode(BaseModel):
    chapter_id: str
    title: str
    slide_range: tuple[int, int]  # inclusive, 0-based slide indexes
    depth: Depth = "intuition"
    mastery_status: MasteryStatus = "not_started"
    mastery_score: int = Field(default=0, ge=0, le=100)
    summary: str = ""
    key_concepts: list[str] = Field(default_factory=list)  # also biases speech recognition
    concepts: list[ConceptMastery] = Field(default_factory=list)
    # The professor's framing of the chapter (filled by the syllabus/lecture planner):
    why: str = ""  # why this chapter matters: the problem it solves
    objectives: list[str] = Field(default_factory=list)  # measurable outcomes ("derive...", "choose...")
    prerequisites: list[str] = Field(default_factory=list)  # assumed knowledge it builds on
    misconceptions: list[str] = Field(default_factory=list)  # wrong beliefs students typically bring
    # Slides (0-based) after which the student gets a recap quiz: always the chapter's last slide, plus
    # breaks the professor chose inside long chapters. Normalized on construction (see recap_points).
    recap_after: list[int] = Field(default_factory=list)

    @model_validator(mode="after")
    def _normalize_recaps(self) -> "SyllabusNode":
        self.recap_after = recap_points(self.slide_range[0], self.slide_range[1], self.recap_after)
        return self

    def recap_segments(self) -> list[tuple[int, int]]:
        """The (first, last) slide span each recap covers, in order."""
        spans, start = [], self.slide_range[0]
        for point in self.recap_after:
            spans.append((start, point))
            start = point + 1
        return spans


MIN_SLIDES_PER_RECAP = 3  # a recap after fewer slides than this interrupts more than it helps
MAX_SLIDES_PER_RECAP = 8  # longer stretches without retrieval practice are where students drift


def recap_points(first: int, last: int, proposed: list[int] | tuple[int, ...] = ()) -> list[int]:
    """Where recaps go in the chapter ``first..last``: the professor's proposed breaks, kept only when every
    span is at least MIN_SLIDES_PER_RECAP slides, always the chapter's last slide, and spans longer than
    MAX_SLIDES_PER_RECAP split evenly."""
    if last < first:
        return []
    points: list[int] = []
    start = first
    for p in sorted({p for p in proposed if first <= p < last}):
        if p - start + 1 >= MIN_SLIDES_PER_RECAP and last - p >= MIN_SLIDES_PER_RECAP:
            points.append(p)
            start = p + 1
    points.append(last)
    out, start = [], first
    for p in points:
        span = p - start + 1
        pieces = -(-span // MAX_SLIDES_PER_RECAP)  # ceil
        for k in range(1, pieces):
            out.append(start + round(span * k / pieces) - 1)
        out.append(p)
        start = p + 1
    return out


class Prerequisite(BaseModel):
    """Assumed knowledge, with what a student needs to recall it and a quick check."""

    concept: str
    why_needed: str = ""
    refresher: str = ""
    check_question: str = ""


class CourseBrief(BaseModel):
    """How a professor frames the whole deck: why it matters, for whom, what it assumes, what it delivers."""

    audience: str = ""
    big_idea: str = ""
    why: str = ""
    hook: str = ""
    prerequisites: list[Prerequisite] = Field(default_factory=list)
    objectives: list[str] = Field(default_factory=list)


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


class ExtraSlide(BaseModel):
    """A slide made mid-session ("show me another worked example"). It is not part of the deck's numbering:
    it sits after deck slide ``after_index`` (0-based) and shows as "5a", "5b" in the viewer."""

    extra_id: str
    after_index: int = Field(ge=0)
    request: str = ""  # what the student asked to see
    title: str = ""  # the slide's headline
    role: str = ""
    image_key: str  # storage key of the PNG
    html_key: str  # storage key of the authored HTML
    text: str = ""  # the slide's plain text, as the tutor's context shows it
    teaching_notes: str = ""  # the professor's private notes for this slide (never sent to the browser)
    created_at: str = ""  # ISO-8601 UTC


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
    slide_notes: dict[str, list[str]] = Field(default_factory=dict)
    notes_mode: NotesMode = "auto"
    citations: list[Citation] = Field(default_factory=list)
    diagrams: list[Diagram] = Field(default_factory=list)
    assignments: list[Assignment] = Field(default_factory=list)
    rolling_summary: str = ""
    baseline: str = ""  # what the student said they already know (calibration)
    brief: Optional[CourseBrief] = None  # why / prerequisites / objectives for the whole deck
    extra_slides: list[ExtraSlide] = Field(default_factory=list)  # made mid-session, in creation order
    touched_at: Optional[str] = None  # when anything in it last changed, ISO-8601 UTC; set by StateManager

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

    def readiness_summary(self) -> ReadinessSummary:
        open_misc = len(self.open_misconceptions)
        resolved_misc = sum(1 for m in self.misconceptions if m.status == "resolved")
        chapters_total = len(self.syllabus)
        chapters_mastered = sum(1 for c in self.syllabus if c.mastery_status == "mastered")

        concepts_total = 0
        concepts_mastered = 0
        concepts_developing = 0
        concepts_weak = 0
        chapter_scores: list[int] = []

        for c in self.syllabus:
            fallback_score = 100 if c.mastery_status == "mastered" else (55 if c.mastery_status == "in_progress" else 0)
            ch_score = max(c.mastery_score, fallback_score) if c.mastery_status == "mastered" else (c.mastery_score or fallback_score)
            chapter_scores.append(ch_score)

            if c.concepts:
                for cm in c.concepts:
                    concepts_total += 1
                    score = cm.score if (cm.attempts > 0 or cm.score > 0) else fallback_score
                    if score >= 80:
                        concepts_mastered += 1
                    elif score >= 50:
                        concepts_developing += 1
                    elif cm.attempts > 0 or c.mastery_status != "not_started":
                        concepts_weak += 1
            else:
                for _ in c.key_concepts:
                    concepts_total += 1
                    if fallback_score >= 80:
                        concepts_mastered += 1
                    elif fallback_score >= 50:
                        concepts_developing += 1

        if chapter_scores:
            base_score = round(sum(chapter_scores) / len(chapter_scores))
        else:
            base_score = 0
        penalty = min(25, open_misc * 6)
        readiness_score = max(0, min(100, base_score - penalty))

        exam_passed = any(a.kind == "final_exam" and a.status == "graded" and (a.score or 0) >= 0.8 for a in self.assignments)
        if not self.syllabus:
            action = "Build the course outline to unlock subtopic tracking, checkpoints, and exam readiness."
        elif open_misc > 0:
            action = f"Drill and clear {open_misc} open misconception{'s' if open_misc != 1 else ''} before testing."
        elif chapters_mastered < chapters_total:
            next_ch = next((c for c in self.syllabus if c.mastery_status != "mastered"), self.syllabus[0])
            action = f'Study "{next_ch.title}" and pass its checkpoint (80%+) to master it.'
        elif not exam_passed:
            action = "All chapters mastered — start the Final Exam with spoken teach-back."
        else:
            action = "Ready! Review any lower-scoring subtopics to lock in long-term retention."

        return ReadinessSummary(
            readiness_score=readiness_score,
            chapters_mastered=chapters_mastered,
            chapters_total=chapters_total,
            concepts_total=concepts_total,
            concepts_mastered=concepts_mastered,
            concepts_developing=concepts_developing,
            concepts_weak=concepts_weak,
            open_misconceptions=open_misc,
            resolved_misconceptions=resolved_misc,
            recommended_action=action,
        )


def extras_after(project: ProjectState, index: int) -> list[ExtraSlide]:
    """The extra slides shown after deck slide ``index``, in the order they were made."""
    return [extra for extra in project.extra_slides if extra.after_index == index]


# A turn record is a canonical message tagged with its turn_id.
TurnRecord = CanonicalMessage


class TutorStyle(BaseModel):
    """How the student wants to be taught, from the settings page. The defaults are the tutor's normal manner."""

    questioning: Literal["explain", "balanced", "ask"] = "balanced"
    # Misses in a row before the tutor stops asking and explains; None = ``policy.BREAKER_THRESHOLD``.
    patience: Optional[int] = Field(default=None, ge=1, le=4)
    length: Literal["brief", "normal", "detailed"] = "normal"
    about: str = Field(default="", max_length=MAX_ABOUT_CHARS)
    slide_marks: bool = True  # the tutor may draw on the slide
    diagrams: bool = True  # the tutor may make diagrams
    fact_checks: bool = True  # the tutor may check slide claims on the web


class SlideKnob(BaseModel):
    """A quantity on the slide that the student, or the tutor, can move; ``value`` is where it stands now."""

    id: str
    label: str = ""
    value: float
    min: float
    max: float


class PupilVisit(BaseModel):
    """A pupil the student is teaching (``agents/pupil.py``). Lives in the session only."""

    name: str
    concept: str
    belief: str = ""  # what it gets wrong at first
    chapter_id: Optional[str] = None
    misconception_id: Optional[str] = None  # set when the wrong idea was the student's own
    lines: list[tuple[Literal["teacher", "pupil"], str]] = Field(default_factory=list)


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
    style: TutorStyle = Field(default_factory=TutorStyle)
    hints_given: int = 0  # hints on the question that is open now (each one gives away a little more)
    slide_knobs: list[SlideKnob] = Field(default_factory=list)  # of the slide on screen
    viewing_extra_id: Optional[str] = None  # the extra slide the student has open, if any (not persisted)
    pupil: Optional[PupilVisit] = None  # set while seats are swapped
