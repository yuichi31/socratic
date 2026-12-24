"""Stage 2 of deck authoring: write each slide as a spec, for the slide engine to draw.

Every slide is authored separately as a ``SlideSpec`` (``spec.py``): a headline, one figure, a few remarks, and the
formulas behind its numbers. The author is told what the slide must teach (from the lecture plan), where it sits in the
story and which figures exist (``slide_guide.py``); the engine does the layout and the arithmetic.

``repair_slide`` sends what was wrong with the drawn slide back to the author once, with the spec and the picture.

When a slide's numbers were computed by running code (``compute.py``), the author, repair and review prompts carry
them as ``SlideFacts``; the author must use them verbatim. Without facts the prompts are unchanged.

``author_slide`` can also be told which problems a previous version had, so a fresh attempt picks a different figure
instead of patching the old one.
"""

from __future__ import annotations

import json
from typing import Optional, Sequence

from pydantic import BaseModel, Field

from backend.authoring.compute import SlideFacts, facts_brief, facts_only
from backend.authoring.plan import POINTS_ROLES, LecturePlan, PlannedSlide
from backend.authoring.slide_guide import AUTHOR_SYSTEM, EXAMPLE, FIGURES, NUMBERS, ROLE_IDEAS, WRITING
from backend.authoring.spec import SPEC_SCHEMA, SlideSpec
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, TextPart
from backend.llm.structured import generate_json

AUTHOR_ROLE = "author"


def _first_words(text: str, limit: int = 14) -> str:
    return " ".join(text.split()[:limit])


def _deck_context(plan: LecturePlan, index: int) -> str:
    outline = "\n".join(
        f"{'>>' if i == index else '  '} {i + 1}. [{s.role}] {s.headline}" + (f" (figure: {_first_words(s.visual)})" if s.visual else "")
        for i, s in enumerate(plan.slides)
    )
    chapters = "; ".join(f"{i}. {c.title}" for i, c in enumerate(plan.chapters, 1))
    return (
        f"DECK: {plan.title}\nAudience: {plan.audience}\nBig idea: {plan.big_idea}\nChapters: {chapters}\n"
        f"Slide outline (you are writing the one marked >>; don't draw a figure that another slide already has):\n{outline}"
    )


ALIVE = ("plot", "dots", "bars", "grid")


def _figure_lines(plan: LecturePlan, slide: PlannedSlide) -> list[str]:
    """The planned figure, and when a lecture leans on the same kind too often, what to use instead."""
    lines = [f"Figure: {slide.figure or 'your choice'}{'. ' + slide.visual if slide.visual else ''}"]
    earlier = [s.figure for s in plan.slides[: plan.slides.index(slide)]]
    levers = [v.id for v in plan.example.values if v.min is not None and v.max is not None] if plan.example else []
    tired = (slide.figure == "versus" and "versus" in earlier) or (slide.figure == "points" and slide.role not in POINTS_ROLES)
    if tired:
        lines.append(f"The lecture has enough of `{slide.figure}`: show this one as {', '.join(ALIVE)}, flow or steps instead.")
    if levers and slide.role not in POINTS_ROLES and slide.figure in ("", *ALIVE):
        lines.append(f"The student can move {' and '.join(f'`{v}`' for v in levers)}: build the figure from the formulas so it answers.")
    return lines


def _slide_brief(plan: LecturePlan, slide: PlannedSlide) -> str:
    chapter = plan.chapter_of(slide)
    lines = [
        f"THIS SLIDE (role: {slide.role}{', chapter: ' + chapter.title if chapter else ''})",
        f"Headline: {slide.headline}",
        f"What it must get across: {slide.key_message}" if slide.key_message else "",
        *(["Material (pick what the figure needs; most of it belongs in what the tutor says):"] if slide.content else []),
        *[f"- {c}" for c in slide.content],
        *_figure_lines(plan, slide),
        f"The tutor will ask: {slide.check_question}" if slide.check_question else "",
        f"Wrong belief it guards against: {slide.misconception}" if slide.misconception else "",
    ]
    if slide.role == "title":
        lines += [f"Hook: {plan.hook}", f"Big idea: {plan.big_idea}"]
    elif slide.role == "why":
        lines.append(f"Why this matters: {plan.why}")
    elif slide.role == "prerequisites":
        lines += ["Assumed knowledge:"] + [f"- {p.concept}: {p.refresher}" for p in plan.prerequisites]
    elif slide.role in ("objectives", "overview"):
        lines += ["Objectives:"] + [f"- {o}" for o in plan.objectives]
    if slide.role in ROLE_IDEAS:
        lines.append(f"For this kind of slide: {ROLE_IDEAS[slide.role]}")
    return "\n".join(line for line in lines if line)


def _example_part(plan: LecturePlan) -> list[str]:
    """The case the whole lecture works with, so its numbers agree from slide to slide."""
    example = plan.example
    if example is None or not example.story.strip():
        return []
    lines = [f"THE LECTURE'S EXAMPLE (use this case and these numbers whenever the slide needs any): {example.story}"]
    if example.values:
        lines.append("values: " + json.dumps([v.model_dump(exclude_none=True) for v in example.values], ensure_ascii=False))
    if example.formulas:
        lines.append("formulas: " + json.dumps(example.formulas, ensure_ascii=False))
        lines.append("Copy the ones you use into this slide's `values` and `formulas`, unchanged.")
    return ["\n".join(lines)]


def _numbers_part(facts: Optional[SlideFacts]) -> list[str]:
    """The verified numbers as one prompt block, or nothing when the slide was not computed."""
    brief = facts_brief(facts) if facts is not None else ""
    return [brief] if brief else []


def _guide() -> list[str]:
    return [WRITING, NUMBERS, FIGURES, EXAMPLE]


def author_prompt(
    plan: LecturePlan, index: int, facts: Optional[SlideFacts] = None, avoid: Sequence[str] = (), request: str = ""
) -> str:
    parts = [*_guide(), _deck_context(plan, index), *_example_part(plan), _slide_brief(plan, plan.slides[index]),
             *_numbers_part(facts)]
    if avoid:
        parts.append(
            f"A previous version of this slide failed review: {'; '.join(avoid)}. "
            "Choose a DIFFERENT figure or a simpler idea; don't patch the old one."
        )
    if request.strip():  # a student's redo request, e.g. "simpler" or "use a different example"
        parts.append(f"The student asked: {request.strip()}")
    parts.append(RETURN)
    return "\n\n".join(parts)


RETURN = 'Return the slide as JSON: {"headline", "figure", "notes", "ask", and when used "lede", "values", "formulas"}.'


class SlideReview(BaseModel):
    passed: bool = Field(alias="pass")
    problems: list[str] = []
    fix: str = ""


REVIEW_SCHEMA = {
    "type": "object",
    "properties": {"pass": {"type": "boolean"}, "problems": {"type": "array", "items": {"type": "string"}},
                   "fix": {"type": "string"}},
    "required": ["pass", "problems", "fix"],
}

REVIEW_ROLE = "qa_vision"


def review_prompt(plan: LecturePlan, index: int, facts: Optional[SlideFacts] = None) -> str:
    slide = plan.slides[index]
    # Only the values are shown here: the reviewer checks the slide's numbers against them, not the plot points.
    computed = (
        f"These numbers were computed by code: {facts_only(facts)}. List any number on the slide that contradicts "
        "them as a problem. "
        if facts is not None and facts.facts
        else ""
    )
    return (
        f"This is slide {index + 1} (role: {slide.role}) of a lecture on \"{plan.title}\", exactly as students will see "
        f"it. It has to get this across: {slide.key_message or slide.headline}\n\n"
        "Look only for mistakes that would mislead or stop a student: something factually or numerically wrong; a figure that "
        "contradicts the headline or is mislabelled; numbers on the slide that disagree with each other; an unexplained "
        "technical word the lecture hasn't used; labels that cover each other; leftover markup or placeholders. "
        "The question beside the blue question mark is left open on purpose, and the tutor explains the slide aloud. Empty "
        "space, few words and plain style are intended: never ask for more content, other wording or another layout. Curves, bars "
        "and dots are drawn by a program from the formulas: don't count or measure them. "
        + computed
        + "pass=true when there is no such mistake; most slides pass. problems: each one concrete, naming the label or "
        "number. fix: what to change, in one or two sentences."
    )


async def review_slide(
    router: ModelRouter, plan: LecturePlan, index: int, png: bytes, facts: Optional[SlideFacts] = None
) -> SlideReview:
    return await generate_json(
        router, REVIEW_ROLE,
        [TextPart(text=review_prompt(plan, index, facts)), ImagePart(data=png, label="rendered slide")],
        REVIEW_SCHEMA, SlideReview, purpose="deck.review",
    )


async def author_slide(
    router: ModelRouter, plan: LecturePlan, index: int, facts: Optional[SlideFacts] = None, *,
    avoid: Sequence[str] = (), request: str = "",
) -> SlideSpec:
    return await generate_json(
        router, AUTHOR_ROLE, [TextPart(text=author_prompt(plan, index, facts, avoid, request))], SPEC_SCHEMA, SlideSpec,
        system=AUTHOR_SYSTEM, purpose="deck.author",
    )


async def repair_slide(
    router: ModelRouter, plan: LecturePlan, index: int, spec: SlideSpec, issues: list[str], png: Optional[bytes] = None,
    facts: Optional[SlideFacts] = None,
) -> SlideSpec:
    """One revision of a slide with something wrong on it."""
    previous = json.dumps(spec.to_json(), ensure_ascii=False)
    parts: list = [TextPart(text="\n\n".join([
        *_guide(),
        _deck_context(plan, index),
        *_example_part(plan),
        _slide_brief(plan, plan.slides[index]),
        *_numbers_part(facts),
        f"Your previous version of this slide:\n{previous}",
        "Its problems:\n" + "\n".join(f"- {issue}" for issue in issues),
        "Fix every problem and change nothing else. When something doesn't fit, cut words or rows.",
        RETURN,
    ]))]
    if png:
        parts.append(ImagePart(data=png, label="how your previous version looks"))
    return await generate_json(
        router, AUTHOR_ROLE, parts, SPEC_SCHEMA, SlideSpec, system=AUTHOR_SYSTEM, purpose="deck.repair"
    )
