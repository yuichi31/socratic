"""Planning one extra slide: the professor's answer to "show me another worked example".

  plan_from_project  a lecture plan for a deck that has none (uploads, older decks), built from the
                     deck's own text, brief and syllabus, so the same authoring pipeline can write the extra
  extra_prompt       what the planner is told about the one slide: the outline, the slide it follows,
                     the student's request, and the lecture planner's slide rules (imported, not copied)
  plan_extra_slide   one structured call on the author role, returning a PlannedSlide
  insert_extra       a copy of the plan with the planned slide placed right after its parent

Building the slide (author, render, audit, review) is ``build_one_slide`` in ``pipeline.py``; storing it
and recording it on the project is ``extra_slides.py``. Nothing here touches a deck slide.
"""

from __future__ import annotations

from typing import Sequence

from backend.authoring.author import AUTHOR_ROLE
from backend.authoring.plan import SLIDE_ROLES, LecturePlan, PlannedChapter, PlannedPrerequisite, PlannedSlide
from backend.authoring.plan_prompts import (
    CONTENT_RULE,
    HEADLINE_MAX_CHARS,
    HEADLINE_RULE,
    PLAN_SYSTEM,
    REAL_WORLD,
    VISUAL_RULE,
)
from backend.ingestion.slides import Slide
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import ProjectState

MAX_CONTENT_POINTS = 6  # the first lines after a slide's headline become its points; more is a wall of text
SHORT_TITLE_CHARS = 40  # the footer's short title, as the lecture planner asks for
MIN_EXTRA_REQUEST_CHARS = 3  # what the slide should show, at least; the make_slide tool asks for the same
MAX_EXTRA_REQUEST_CHARS = 500  # the student's words, as the redo endpoint caps them

_STR = {"type": "string"}
_STRS = {"type": "array", "items": _STR}
EXTRA_SCHEMA = {
    "type": "object",
    "properties": {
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
    "required": ["role", "headline", "key_message", "content", "visual", "talk_track", "check_question",
                 "check_answer", "misconception"],
}


def _lines(text: str) -> list[str]:
    return [" ".join(line.split()) for line in (text or "").splitlines() if line.strip()]


def _chapter_numbers(project: ProjectState, slides: Sequence[Slide]) -> list[int]:
    """1-based chapter of each slide: the syllabus chapter that holds it, carried forward so chapters never go back."""
    numbers: list[int] = []
    current = 1
    for slide in slides:
        found = next(
            (n for n, c in enumerate(project.syllabus, 1) if c.slide_range[0] <= slide.index <= c.slide_range[1]),
            None,
        )
        current = max(current, found or current)
        numbers.append(current)
    return numbers


def plan_from_project(project: ProjectState, slides: Sequence[Slide]) -> LecturePlan:
    """A lecture plan for a deck without one: framing from the brief, chapters from the syllabus, and one
    planned slide per deck slide. The headline is the slide's first line of text, the points are the lines after."""
    title = (project.title or project.project_id).strip()
    brief = project.brief
    chapters = [
        PlannedChapter(
            title=c.title, why=c.why, objectives=list(c.objectives), prerequisites=list(c.prerequisites),
            misconceptions=list(c.misconceptions), key_concepts=list(c.key_concepts),
        )
        for c in project.syllabus
    ] or [PlannedChapter(title=title)]
    planned: list[PlannedSlide] = []
    for slide, chapter in zip(slides, _chapter_numbers(project, slides)):
        lines = _lines(slide.text)
        headline = (lines[0] if lines else f"Slide {slide.index + 1}")[:HEADLINE_MAX_CHARS]
        planned.append(PlannedSlide(
            chapter=min(chapter, len(chapters)), role="concept", headline=headline,
            content=lines[1 : 1 + MAX_CONTENT_POINTS],
        ))
    return LecturePlan(
        title=title,
        short_title=title[:SHORT_TITLE_CHARS],
        audience=brief.audience if brief else "",
        big_idea=brief.big_idea if brief else "",
        why=brief.why if brief else "",
        hook=brief.hook if brief else "",
        prerequisites=[PlannedPrerequisite(**p.model_dump()) for p in brief.prerequisites] if brief else [],
        objectives=list(brief.objectives) if brief else [],
        chapters=chapters,
        slides=planned,
    )


def extra_prompt(plan: LecturePlan, after_index: int, request: str) -> str:
    follows = plan.slides[after_index]
    outline = "\n".join(
        f"{'>>' if i == after_index else '  '} {i + 1}. [{s.role}] {s.headline}" for i, s in enumerate(plan.slides)
    )
    points = "\n".join(f"- {c}" for c in follows.content) or "- (no points listed)"
    parts = [
        f"DECK: {plan.title}\nAudience: {plan.audience}\nBig idea: {plan.big_idea}",
        f"The student asked to see something this deck does not show. Their words: \"{request.strip()}\"",
        f"Plan ONE extra slide that goes right after slide {after_index + 1} (marked >>), drawn as the professor "
        "would on the spot. It is not a deck slide: it gives the example, view or check the student asked for, "
        "and it leads back into the lecture.",
        f"SLIDE IT FOLLOWS (slide {after_index + 1}): {follows.headline}\nIts substance:\n{points}",
        f"SLIDE OUTLINE:\n{outline}",
        "The slide-writing rules the lecture planner follows:",
        HEADLINE_RULE,
        CONTENT_RULE,
        VISUAL_RULE,
        REAL_WORLD,
        "Return JSON with role (the slide's job, e.g. worked_example for a new example), headline, key_message, "
        "content, visual, talk_track, check_question, check_answer and misconception. Fill every field.",
    ]
    return "\n\n".join(parts)


async def plan_extra_slide(router: ModelRouter, plan: LecturePlan, after_index: int, request: str) -> PlannedSlide:
    """One structured call that writes the extra slide's plan. Raises ValueError when the plan is unusable."""
    if not 0 <= after_index < len(plan.slides):
        raise ValueError(f"slide {after_index} is out of range")
    planned = await generate_json(
        router, AUTHOR_ROLE, [TextPart(text=extra_prompt(plan, after_index, request))], EXTRA_SCHEMA, PlannedSlide,
        system=PLAN_SYSTEM, purpose="deck.extra",
    )
    planned.headline = " ".join(planned.headline.split())[:HEADLINE_MAX_CHARS]
    if not planned.headline:
        raise ValueError("the extra slide came back without a headline")
    return planned


def insert_extra(plan: LecturePlan, after_index: int, slide: PlannedSlide) -> LecturePlan:
    """A copy of ``plan`` with ``slide`` right after ``after_index``, in the same chapter as the slide it follows.
    The extra gets index ``after_index + 1`` in the copy; the original plan is not changed."""
    placed = slide.model_copy(update={"chapter": plan.slides[after_index].chapter, "recap_after": False})
    slides = [*plan.slides[: after_index + 1], placed, *plan.slides[after_index + 1 :]]
    return plan.model_copy(update={"slides": slides})
