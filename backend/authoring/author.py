"""Stage 2 of deck authoring: write each slide, designed for its own content.

Every slide is authored separately as an HTML fragment (with inline SVG for
diagrams and plots, MathML for formulas) on the fixed 1600x900 canvas of
``design.py``. There is no layout template: the author is told what the slide
must teach (from the lecture plan), where it sits in the narrative, and the
design system's tokens, and composes the layout that fits.

``repair_slide`` sends a rendered slide's audit (overflow, overlaps, small
text, sparse canvas) back to the author once, with the previous HTML.
"""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field

from backend.authoring.design import CONTENT_H, SLIDE_W
from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, TextPart
from backend.llm.structured import generate_json

AUTHOR_ROLE = "author"


class AuthoredSlide(BaseModel):
    html: str


AUTHOR_SCHEMA = {"type": "object", "properties": {"html": {"type": "string"}}, "required": ["html"]}

AUTHOR_SYSTEM = (
    "You are a professor who is also an excellent information designer (think Edward Tufte and the best "
    "university lecture slides). You design one slide at a time as HTML with inline SVG, for a real lecture. "
    "Your slides are dense with meaning, visual first, precise, and never generic. Return only the JSON requested."
)

DESIGN_BRIEF = f"""CANVAS AND TECHNICAL RULES
- You write the inside of a {SLIDE_W}x{CONTENT_H}px box (the shell adds a 44px footer below it). Everything must fit
  inside that box: lay out with CSS grid/flex and fixed pixel sizes, give the root element
  `style="width:{SLIDE_W}px;height:{CONTENT_H}px"` and an outer padding of 44-64px. Nothing may overflow or be clipped.
- Output an HTML fragment only (no <html>, <head>, <body>). A <style> block is allowed. No <script>, no images,
  no external URLs or fonts.
- Design tokens (CSS variables already defined): --ink #14171a, --muted #5c6670, --bg #faf9f6, --surface #f2efe9,
  --line #e0dbd1, --accent #0d6e64 (teal, primary), --accent-soft, --amber #b7791f, --amber-soft, --indigo #4c51bf,
  --indigo-soft, --rose #c0395a (errors/warnings), --rose-soft; fonts var(--sans), var(--serif) (headlines),
  var(--mono) (code). Use colour to encode meaning (one colour per idea, consistent across the slide), not decoration.
- Type scale: headline 36-44px in var(--serif), at most two lines; body 22-28px; diagram labels and table text at
  least 18px. NOTHING smaller than 18px as rendered.
- SVG text scales with the viewBox. Make each <svg>'s viewBox the same size, in px, as the box it is drawn in
  (for example width:700px;height:420px with viewBox="0 0 700 420"), so font-size="20" renders at 20px.
- Diagrams, flows, timelines, plots, architecture: inline <svg> with a viewBox, sized by CSS to fill their region.
  Label everything. Keep every label inside the viewBox with margin; compute coordinates carefully so labels never
  collide with each other or with lines. Arrows via <marker>. For plots, compute at least 12 real points from the
  actual function or data, label axes with units, and annotate the key point (break-even, knee, optimum).
- Formulas: MathML (<math> ... </math>, display="block" for standalone equations). Explain every symbol nearby.
- Tables: <table> with a header row; code: <pre><code> (at most 14 lines).
- Put data-anchor="short label" on the 3-6 elements a lecturer would point at (a formula, a diagram part,
  a table row, a key number), so the tutor can circle them later.

DESIGN PRINCIPLES
- Assertion-evidence: the headline is the slide's claim as a full sentence (use the planned headline, tightened if
  needed); the body is the EVIDENCE: a visual plus the substance that proves the claim.
- No template. Choose the layout this content needs: a large diagram with callouts, a two-column comparison, a
  step-by-step worked example with real numbers, a timeline, an annotated equation, a matrix, a before/after, a
  concept map, a myth-vs-reality split... Vary the composition from slide to slide.
- Fill the canvas with meaning: content (text and graphics) should occupy 65-90% of the area. No big empty regions,
  no lonely bullets. Make visuals large (often half the slide or more).
- Text is concise but substantive: short phrases, concrete nouns, real numbers, units. No filler like
  "Introduction" or "Key points". At most ~70 words of running text outside the visual.
- Clear hierarchy: one focal point, then supporting detail; align to a grid; generous but consistent gaps (24-40px).
"""

ROLE_IDEAS = {
    "title": "Deck title, the hook as a provocative question, and a striking visual of the hook scenario "
    "(the failure, the puzzle, the system at stake). Also name the audience and the big idea in one line.",
    "why": "Make the stakes concrete: the problem, what breaks without this idea, with numbers; a visual of the "
    "pain (a latency bar, a failure timeline, a cost comparison).",
    "prerequisites": "What the student must already know, each with its refresher and a tiny visual or formula "
    "cue; show where each prerequisite is used later in the lecture.",
    "objectives": "The objectives as outcomes the student will be able to do, and a visual roadmap of the chapters "
    "showing how they build on each other.",
    "worked_example": "Step-by-step with real numbers; show each intermediate result; highlight the final answer and "
    "what it means.",
    "misconception": "Myth vs reality: the tempting wrong belief, why it is tempting, the counter-example that "
    "breaks it, and the correct model.",
    "comparison": "A comparison that makes trade-offs visible (table or side-by-side diagrams) with a verdict per "
    "situation.",
    "derivation": "The derivation step by step, each step justified in a few words; box the result and say what "
    "it implies.",
    "synthesis": "How the pieces connect: a concept map or decision flow tying the chapters together.",
    "practice": "2-3 problems of rising difficulty with the givens laid out clearly (no answers on the slide).",
}


def _deck_context(plan: LecturePlan, index: int) -> str:
    outline = "\n".join(
        f"{'>>' if i == index else '  '} {i + 1}. [{s.role}] {s.headline}" for i, s in enumerate(plan.slides)
    )
    chapters = "; ".join(f"{i}. {c.title}" for i, c in enumerate(plan.chapters, 1))
    return (
        f"DECK: {plan.title}\nAudience: {plan.audience}\nBig idea: {plan.big_idea}\nChapters: {chapters}\n"
        f"Slide outline (you are writing the one marked >>):\n{outline}"
    )


def _slide_brief(plan: LecturePlan, slide: PlannedSlide) -> str:
    chapter = plan.chapter_of(slide)
    lines = [
        f"THIS SLIDE (role: {slide.role}{', chapter: ' + chapter.title if chapter else ''})",
        f"Headline (assertion): {slide.headline}",
        f"Key message: {slide.key_message}",
        "Must contain:",
        *[f"- {c}" for c in slide.content],
        f"Visual: {slide.visual}",
    ]
    if slide.misconception:
        lines.append(f"Guards against the misconception: {slide.misconception}")
    if slide.role == "title":
        lines += [f"Hook: {plan.hook}", f"Big idea: {plan.big_idea}"]
    elif slide.role == "why":
        lines.append(f"Why this matters: {plan.why}")
    elif slide.role == "prerequisites":
        lines += ["Assumed knowledge:"] + [
            f"- {p.concept}: {p.refresher} (needed because: {p.why_needed})" for p in plan.prerequisites
        ]
    elif slide.role == "objectives":
        lines += ["Objectives:"] + [f"- {o}" for o in plan.objectives]
        lines += ["Chapters:"] + [f"- {c.title}: {c.why}" for c in plan.chapters]
    if slide.role in ROLE_IDEAS:
        lines.append(f"Ideas for this kind of slide (not a template): {ROLE_IDEAS[slide.role]}")
    return "\n".join(lines)


def author_prompt(plan: LecturePlan, index: int) -> str:
    return "\n\n".join([
        _deck_context(plan, index),
        _slide_brief(plan, plan.slides[index]),
        DESIGN_BRIEF,
        "Return JSON: {\"html\": \"<the slide fragment>\"}.",
    ])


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


def review_prompt(plan: LecturePlan, index: int) -> str:
    slide = plan.slides[index]
    return (
        f"This is slide {index + 1} of a lecture on \"{plan.title}\", rendered exactly as students will see it. "
        f"Its claim: \"{slide.headline}\". It must show: {slide.visual}\n\n"
        "Review it like a meticulous designer and professor before a lecture. List every concrete defect: text "
        "overlapping other text, lines, arrows or shapes; labels spilling out of their boxes or cut off at an "
        "edge; arrows that point at nothing or the wrong thing; text too small to read; large empty regions; "
        "misaligned or cramped elements; anything factually or numerically wrong on the slide; a visual that "
        "does not actually show what it claims. Say exactly where each defect is (which label, which box). "
        "pass=true only when nothing needs fixing. fix: the concrete changes to make, in one paragraph."
    )


async def review_slide(router: ModelRouter, plan: LecturePlan, index: int, png: bytes) -> SlideReview:
    return await generate_json(
        router, REVIEW_ROLE, [TextPart(text=review_prompt(plan, index)), ImagePart(data=png, label="rendered slide")],
        REVIEW_SCHEMA, SlideReview, purpose="deck.review",
    )


async def author_slide(router: ModelRouter, plan: LecturePlan, index: int) -> str:
    result = await generate_json(
        router, AUTHOR_ROLE, [TextPart(text=author_prompt(plan, index))], AUTHOR_SCHEMA, AuthoredSlide,
        system=AUTHOR_SYSTEM, purpose="deck.author",
    )
    return result.html


async def repair_slide(
    router: ModelRouter, plan: LecturePlan, index: int, html: str, issues: list[str], png: Optional[bytes] = None
) -> str:
    """One revision of a slide whose render failed the layout audit."""
    parts: list = [TextPart(text="\n\n".join([
        _deck_context(plan, index),
        _slide_brief(plan, plan.slides[index]),
        DESIGN_BRIEF,
        "Your previous HTML for this slide rendered with these problems (measured in a real browser):",
        "\n".join(f"- {issue}" for issue in issues),
        "Fix every problem. Keep what works; if content does not fit, tighten the text or resize the visual "
        "rather than dropping substance. If the slide is too sparse, enlarge the visual and add substance from the "
        "brief.",
        f"Previous HTML:\n{html}",
        "Return JSON: {\"html\": \"<the corrected slide fragment>\"}.",
    ]))]
    if png:
        parts.append(ImagePart(data=png, label="how your previous version rendered"))
    result = await generate_json(
        router, AUTHOR_ROLE, parts, AUTHOR_SCHEMA, AuthoredSlide, system=AUTHOR_SYSTEM, purpose="deck.repair"
    )
    return result.html
