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

The plan is one structured call on ``deep_grader`` (the strongest model):
it is a single request per deck and its quality bounds everything after it.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import Depth

PLAN_ROLE = "deep_grader"
MIN_SLIDES, MAX_SLIDES = 6, 24

SlideRole = Literal[
    "title", "why", "prerequisites", "objectives", "concept", "mechanism", "worked_example",
    "comparison", "derivation", "misconception", "application", "synthesis", "practice",
]
SLIDE_ROLES: tuple[str, ...] = SlideRole.__args__  # type: ignore[attr-defined]


class PlannedPrerequisite(BaseModel):
    concept: str
    why_needed: str = ""  # where this lecture relies on it
    refresher: str = ""  # the one or two sentences a student needs to recall it
    check_question: str = ""  # a quick question that reveals whether they have it


class PlannedChapter(BaseModel):
    title: str
    why: str = ""
    objectives: list[str] = Field(default_factory=list)
    prerequisites: list[str] = Field(default_factory=list)
    misconceptions: list[str] = Field(default_factory=list)
    key_concepts: list[str] = Field(default_factory=list)


class PlannedSlide(BaseModel):
    chapter: int = 1  # 1-based index into chapters
    role: str = "concept"
    headline: str  # an assertion: a full-sentence claim the slide proves
    key_message: str = ""
    content: list[str] = Field(default_factory=list)  # the substance the slide must carry
    visual: str = ""  # the visual that carries the evidence, and what it encodes
    talk_track: list[str] = Field(default_factory=list)  # what the professor says, beyond the slide
    check_question: str = ""
    check_answer: str = ""
    misconception: str = ""

    @field_validator("role")
    @classmethod
    def _known_role(cls, value: str) -> str:
        value = (value or "concept").strip().lower().replace(" ", "_").replace("-", "_")
        return value if value in SLIDE_ROLES else "concept"


class LecturePlan(BaseModel):
    title: str
    short_title: str = ""  # <= 40 characters, for slide footers
    audience: str = ""
    big_idea: str = ""
    why: str = ""
    hook: str = ""
    prerequisites: list[PlannedPrerequisite] = Field(default_factory=list)
    objectives: list[str] = Field(default_factory=list)
    chapters: list[PlannedChapter] = Field(default_factory=list)
    slides: list[PlannedSlide] = Field(default_factory=list)

    def chapter_of(self, slide: PlannedSlide) -> Optional[PlannedChapter]:
        if not self.chapters:
            return None
        return self.chapters[min(max(slide.chapter, 1), len(self.chapters)) - 1]


_STR = {"type": "string"}
_STRS = {"type": "array", "items": _STR}

PLAN_SCHEMA = {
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
                    "key_message": _STR,
                    "content": _STRS,
                    "visual": _STR,
                    "talk_track": _STRS,
                    "check_question": _STR,
                    "check_answer": _STR,
                    "misconception": _STR,
                },
                "required": ["chapter", "role", "headline", "key_message", "content", "visual", "talk_track",
                             "check_question", "check_answer", "misconception"],
            },
        },
    },
    "required": ["title", "short_title", "audience", "big_idea", "why", "hook", "prerequisites", "objectives", "chapters", "slides"],
}

PLAN_SYSTEM = (
    "You are an award-winning university professor designing one lecture for a single student. "
    "You plan backwards from what the student must be able to do, and forwards from what they already know. "
    "You are precise, concrete and technically correct; you prefer real numbers, real systems and worked cases "
    "over generic statements. Return only the JSON requested."
)

DEPTH_STYLE = {
    "intuition": "intuition: mental models, analogies and concrete cases; light notation, no proofs",
    "implementation": "implementation: how it is built and used; algorithms, data structures, code-level detail, "
    "real numbers and trade-offs",
    "math": "math: definitions, derivations and formulas with every symbol explained; complexity and proofs "
    "where they matter",
}


def plan_prompt(prompt: str, notes: str, depth: Depth, slide_count: int) -> str:
    parts = [
        f"Design a lecture of exactly {slide_count} slides at {DEPTH_STYLE.get(depth, depth)} depth.",
        "Give it a title and a short_title of at most 40 characters (used in slide footers).",
        "",
        "Think like the professor who will teach it:",
        "1. WHY: what concrete problem does this topic solve, and what goes wrong without it? Write `why` as 2-3 "
        "sentences a student would find compelling, and a `hook`: a specific scenario, puzzle or failure that "
        "opens the lecture.",
        "2. ASSUMED KNOWLEDGE: list the 2-5 prerequisites the lecture builds on. For each: why this lecture needs "
        "it, a refresher a student can read in 15 seconds, and one quick check question.",
        "3. OBJECTIVES: 3-5 measurable outcomes starting with a verb (explain, derive, compute, choose, design, "
        "diagnose...). No 'understand' or 'learn about'.",
        "4. CHAPTERS: 2-4 chapters in teaching order, each with its own why, 2-3 objectives, the prerequisites it "
        "uses, the misconceptions students typically bring to it, and 3-8 key concepts (exact technical terms).",
        "5. SLIDES: the narrative goes familiar -> new: motivate, recall what is needed, build the idea, show how "
        "it works, apply it to a worked case with real numbers, confront a misconception, then synthesize. "
        "Open with these slides in order: role `title` (deck title plus the hook question), role `why`, role "
        "`prerequisites` (recap of the assumed knowledge), role `objectives` (objectives plus a roadmap of the "
        "chapters). Close with a `synthesis` slide (how the pieces connect) and a `practice` slide (2-3 problems "
        "of rising difficulty). Include at least one `worked_example` and one `misconception` slide.",
        "",
        "For every slide:",
        "- headline: an ASSERTION, a full sentence stating the claim this slide proves (for example 'A cache only "
        "pays off when the hit rate beats the cost of a miss'), never a topic label like 'Cache hit rate'. At most "
        "95 characters so it fits on two lines.",
        "- content: 3-7 items of substance the slide must carry: definitions, mechanisms, steps, numbers, "
        "formulas (LaTeX between $...$), comparisons, edge cases. Specific, not generic. Slides are dense with "
        "meaning; no filler.",
        "- visual: the specific visual that carries the evidence and what it encodes (for example 'timeline of a "
        "read: client -> cache miss -> DB -> fill, with latency of each hop in ms'; 'table comparing 3 eviction "
        "policies on 4 criteria'; 'plot of hit rate vs cache size showing diminishing returns'). Choose the form "
        "that fits the idea: diagram, flow, timeline, table, plot, annotated equation, code, before/after, "
        "matrix, map. Vary forms across the deck. The title slide's visual is an evocative illustration of the hook.",
        "- talk_track: 2-4 points the professor SAYS that are not on the slide (intuition, a story, why it matters).",
        "- check_question / check_answer: one question that tests understanding of this slide (predict, explain "
        "why, spot the flaw), with the expected answer. Empty only for the title slide.",
        "- misconception: the wrong belief this slide guards against, if any.",
        "- chapter: the 1-based chapter the slide belongs to; chapters are contiguous and in order.",
    ]
    if notes.strip():
        parts += [
            "",
            "SOURCE NOTES (the student's own material). Cover everything important in them, in a sensible teaching "
            "order, and keep their terminology. Add the why, prerequisites, objectives, worked example and "
            "misconceptions a professor would add; correct anything that is wrong and say so in the talk track.",
            notes.strip()[:16000],
        ]
    if prompt.strip():
        parts += ["", f"STUDENT'S REQUEST: {prompt.strip()[:2000]}"]
    return "\n".join(parts)


def clamp_slide_count(n: int) -> int:
    return min(max(n, MIN_SLIDES), MAX_SLIDES)


async def plan_lecture(router: ModelRouter, *, prompt: str, notes: str, depth: Depth, slide_count: int) -> LecturePlan:
    n = clamp_slide_count(slide_count)
    plan = await generate_json(
        router, PLAN_ROLE, [TextPart(text=plan_prompt(prompt, notes, depth, n))], PLAN_SCHEMA, LecturePlan,
        system=PLAN_SYSTEM, purpose="deck.plan",
    )
    if not plan.slides:
        raise ValueError("the lecture plan has no slides")
    for slide in plan.slides:  # chapters must be contiguous and in range
        slide.chapter = min(max(slide.chapter, 1), max(len(plan.chapters), 1))
    for prev, cur in zip(plan.slides, plan.slides[1:]):
        cur.chapter = max(cur.chapter, prev.chapter)
    return plan
