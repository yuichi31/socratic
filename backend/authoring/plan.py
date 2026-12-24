"""Stage 1 of deck authoring: design the lecture before writing any slide.

A professor plans a lecture backwards from what the student should be able to
do, and forwards from what they already know:

  * why this topic matters (the problem it solves, a concrete hook);
  * assumed knowledge (prerequisites), each with a one-line refresher and a
    quick check question the tutor can ask during calibration;
  * 3-5 measurable learning objectives;
  * chapters, each with its own why, objectives, prerequisites and the
    misconceptions students typically bring;
  * a slide-by-slide plan where every slide has a pedagogical role, an
    assertion headline (a full-sentence claim, not a topic label), the
    substance it must contain, the visual that carries its evidence, the
    professor's talk track and a check question.

The student picks a length, not a slide count: ``short`` (5-10 slides),
``medium`` (10-20) or ``long`` (20-30). The professor picks the exact count,
and longer lectures carry more surrounding context and real-world cases. The
plan also marks where recap quizzes go (``recap_after``).

Planning is two steps on ``deep_grader`` (the strongest model), so its time
does not grow with the lecture's length:
  1. the OUTLINE: framing, chapters, and one line per slide (role, headline);
  2. each chapter's slides written in detail, all chapters in parallel, each
     seeing the whole outline so it connects back and sets up what follows.
Prompt text lives in ``plan_prompts.py``.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from backend.authoring.plan_prompts import (
    LENGTHS,
    PLAN_SYSTEM,
    LectureLength,
    chapter_prompt,
    outline_prompt,
)
from backend.authoring.spec import FIGURE_KINDS, Value
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import Depth

__all__ = ["LENGTHS", "LectureLength", "LecturePlan", "PlannedSlide", "fit_length", "plan_lecture"]

log = logging.getLogger(__name__)

PLAN_ROLE = "deep_grader"
MIN_SLIDES = min(spec.min_slides for spec in LENGTHS.values())
MAX_SLIDES = max(spec.max_slides for spec in LENGTHS.values())

SlideRole = Literal[
    "title", "intro", "overview", "why", "prerequisites", "objectives",
    "section_intro", "concept", "mechanism", "worked_example",
    "comparison", "derivation", "misconception", "application",
    "summary", "synthesis", "practice",
]
SLIDE_ROLES: tuple[str, ...] = SlideRole.__args__  # type: ignore[attr-defined]
POINTS_ROLES = frozenset({"summary", "objectives", "prerequisites", "practice", "overview"})  # where a list is the content


class PlannedPrerequisite(BaseModel):
    concept: str
    why_needed: str = ""  # where this lecture relies on it
    refresher: str = ""  # the one or two sentences a student needs to recall it
    check_question: str = ""  # a quick question that reveals whether they have it


class LectureExample(BaseModel):
    """The one case the lecture keeps coming back to, with its numbers as formulas, so slides agree."""

    story: str = ""
    values: list[Value] = Field(default_factory=list)
    formulas: list[str] = Field(default_factory=list)


class PlannedChapter(BaseModel):
    title: str
    why: str = ""
    objectives: list[str] = Field(default_factory=list)
    prerequisites: list[str] = Field(default_factory=list)
    misconceptions: list[str] = Field(default_factory=list)
    key_concepts: list[str] = Field(default_factory=list)


class OutlineSlide(BaseModel):
    chapter: int = 1  # 1-based index into chapters
    role: str = "concept"
    headline: str  # an assertion: a full-sentence claim the slide proves
    recap_after: bool = False  # a recap quiz follows this slide (a natural break)
    figure: str = ""  # which kind of figure carries it (spec.py), "" when the planner didn't say

    @field_validator("role")
    @classmethod
    def _known_role(cls, value: str) -> str:
        value = (value or "concept").strip().lower().replace(" ", "_").replace("-", "_")
        return value if value in SLIDE_ROLES else "concept"

    @field_validator("figure")
    @classmethod
    def _known_figure(cls, value: str) -> str:
        value = (value or "").strip().lower()
        return value if value in FIGURE_KINDS else ""


class PlannedSlide(OutlineSlide):
    key_message: str = ""
    content: list[str] = Field(default_factory=list)  # the substance the slide must carry
    visual: str = ""  # the visual that carries the evidence, and what it encodes
    talk_track: list[str] = Field(default_factory=list)  # what the professor says, beyond the slide
    check_question: str = ""
    check_answer: str = ""
    misconception: str = ""


class _Framing(BaseModel):
    title: str
    short_title: str = ""  # <= 40 characters, for slide footers
    audience: str = ""
    big_idea: str = ""
    why: str = ""
    hook: str = ""
    prerequisites: list[PlannedPrerequisite] = Field(default_factory=list)
    objectives: list[str] = Field(default_factory=list)
    chapters: list[PlannedChapter] = Field(default_factory=list)
    example: Optional[LectureExample] = None


class LectureOutline(_Framing):
    slides: list[OutlineSlide] = Field(default_factory=list)


class LecturePlan(_Framing):
    slides: list[PlannedSlide] = Field(default_factory=list)

    def chapter_of(self, slide: PlannedSlide) -> Optional[PlannedChapter]:
        if not self.chapters:
            return None
        return self.chapters[min(max(slide.chapter, 1), len(self.chapters)) - 1]


class SlideDetail(BaseModel):
    headline: str = ""
    key_message: str = ""
    content: list[str] = Field(default_factory=list)
    visual: str = ""
    talk_track: list[str] = Field(default_factory=list)
    check_question: str = ""
    check_answer: str = ""
    misconception: str = ""


class ChapterSlides(BaseModel):
    slides: list[SlideDetail] = Field(default_factory=list)


_STR = {"type": "string"}
_STRS = {"type": "array", "items": _STR}

OUTLINE_SCHEMA = {
    "type": "object",
    "properties": {
        "title": _STR,
        "short_title": _STR,
        "audience": _STR,
        "big_idea": _STR,
        "why": _STR,
        "hook": _STR,
        "prerequisites": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"concept": _STR, "why_needed": _STR, "refresher": _STR, "check_question": _STR},
                "required": ["concept", "why_needed", "refresher", "check_question"],
            },
        },
        "objectives": _STRS,
        "example": {
            "type": "object",
            "properties": {
                "story": _STR,
                "values": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"id": _STR, "label": _STR, "value": {"type": "number"}, "format": _STR,
                                       "min": {"type": "number"}, "max": {"type": "number"}, "step": {"type": "number"}},
                        "required": ["id", "label", "value"],
                    },
                },
                "formulas": _STRS,
            },
            "required": ["story", "values", "formulas"],
        },
        "chapters": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": _STR, "why": _STR, "objectives": _STRS, "prerequisites": _STRS,
                    "misconceptions": _STRS, "key_concepts": _STRS,
                },
                "required": ["title", "why", "objectives", "prerequisites", "misconceptions", "key_concepts"],
            },
        },
        "slides": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "chapter": {"type": "integer"},
                    "role": {"type": "string", "enum": list(SLIDE_ROLES)},
                    "headline": _STR,
                    "figure": {"type": "string", "enum": list(FIGURE_KINDS)},
                    "recap_after": {"type": "boolean"},
                },
                "required": ["chapter", "role", "headline", "figure", "recap_after"],
            },
        },
    },
    "required": ["title", "short_title", "audience", "big_idea", "why", "hook", "prerequisites", "objectives",
                 "example", "chapters", "slides"],
}

CHAPTER_SCHEMA = {
    "type": "object",
    "properties": {
        "slides": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "headline": _STR,
                    "key_message": _STR,
                    "content": _STRS,
                    "visual": _STR,
                    "talk_track": _STRS,
                    "check_question": _STR,
                    "check_answer": _STR,
                    "misconception": _STR,
                },
                "required": ["headline", "key_message", "content", "visual", "talk_track", "check_question",
                             "check_answer", "misconception"],
            },
        }
    },
    "required": ["slides"],
}


def fit_length(outline: LectureOutline | LecturePlan, length: LectureLength) -> LectureOutline | LecturePlan:
    """Keep within the length's hard cap: drop slides from the middle, never the opening or the close."""
    cap = LENGTHS[length].max_slides
    if len(outline.slides) > cap:
        keep_end = 2
        outline.slides = outline.slides[: cap - keep_end] + outline.slides[-keep_end:]
    return outline


def _ration(outline: LectureOutline) -> None:
    """A lecture of lists and two-sided comparisons is easy to plan and dull to sit through: one `versus`, and `points`
    only where a list is the content. The rest are planned again when their chapter is written."""
    seen = False
    for slide in outline.slides:
        if slide.figure == "versus":
            slide.figure, seen = ("" if seen else "versus"), True
        elif slide.figure == "points" and slide.role not in POINTS_ROLES:
            slide.figure = ""


def _tidy(outline: LectureOutline) -> None:
    """Chapters must exist, be in range, and be contiguous and non-decreasing along the slides."""
    if not outline.chapters:
        outline.chapters = [PlannedChapter(title=outline.title)]
    for slide in outline.slides:
        slide.chapter = min(max(slide.chapter, 1), len(outline.chapters))
    if outline.slides[0].role != "title":
        outline.slides.insert(0, OutlineSlide(chapter=1, role="title", headline=outline.title))
    # The lecture's own opening introduces the first chapter; a chapter page right after it says nothing new.
    outline.slides = [s for s in outline.slides if not (s.role == "section_intro" and s.chapter == 1)] or outline.slides
    for prev, cur in zip(outline.slides, outline.slides[1:]):
        cur.chapter = max(cur.chapter, prev.chapter)


async def _expand(router: ModelRouter, outline: LectureOutline, chapter: int, prompt: str, notes: str, depth: Depth,
                  length: LectureLength) -> list[SlideDetail]:
    result = await generate_json(
        router, PLAN_ROLE, [TextPart(text=chapter_prompt(outline, chapter, prompt, notes, depth, length))],
        CHAPTER_SCHEMA, ChapterSlides, system=PLAN_SYSTEM, purpose="deck.chapter",
    )
    return result.slides


def _merge(outline: LectureOutline, details: dict[int, list[SlideDetail]]) -> LecturePlan:
    slides: list[PlannedSlide] = []
    seen: dict[int, int] = {}
    for skeleton in outline.slides:
        k = seen.get(skeleton.chapter, 0)
        seen[skeleton.chapter] = k + 1
        written = details.get(skeleton.chapter, [])
        detail = written[k] if k < len(written) else SlideDetail()  # a short answer leaves the outline line
        data = skeleton.model_dump() | detail.model_dump(exclude={"headline"})
        if detail.headline.strip():
            data["headline"] = detail.headline.strip()
        slides.append(PlannedSlide(**data))
    return LecturePlan(**outline.model_dump(exclude={"slides"}), slides=slides)


async def plan_lecture(
    router: ModelRouter, *, prompt: str, notes: str, depth: Depth, length: LectureLength
) -> LecturePlan:
    outline = await generate_json(
        router, PLAN_ROLE, [TextPart(text=outline_prompt(prompt, notes, depth, length))], OUTLINE_SCHEMA,
        LectureOutline, system=PLAN_SYSTEM, purpose="deck.outline",
    )
    if not outline.slides:
        raise ValueError("the lecture plan has no slides")
    _tidy(outline)
    fit_length(outline, length)
    _ration(outline)
    chapters = sorted({s.chapter for s in outline.slides})
    expected = {n: sum(s.chapter == n for s in outline.slides) for n in chapters}

    async def write(n: int) -> list[SlideDetail]:
        slides: list[SlideDetail] = []
        try:
            slides = await _expand(router, outline, n, prompt, notes, depth, length)
        except Exception as exc:
            log.warning("chapter %d expansion failed (%s); retrying", n, exc)
        if len(slides) < expected[n]:  # seen live: a whole chapter coming back empty or flaky; one more try
            if slides:
                log.warning("chapter %d: %d slides written for %d planned; retrying", n, len(slides), expected[n])
            try:
                again = await _expand(router, outline, n, prompt, notes, depth, length)
                slides = again if len(again) > len(slides) else slides
            except Exception as exc:
                log.warning("chapter %d retry failed (%s); keeping %d outline fallback(s)", n, exc, len(slides))
        return slides

    written = await asyncio.gather(*(write(n) for n in chapters))
    return _merge(outline, dict(zip(chapters, written)))
