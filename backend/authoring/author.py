"""Stage 2 of deck authoring: write each slide, designed for its own content.

Every slide is authored separately as an HTML fragment (with inline SVG for
diagrams and plots, MathML for formulas) on the fixed 1600x900 canvas of
``design.py``. There is no layout template: the author is told what the slide
must teach (from the lecture plan), where it sits in the narrative, and the
design system's tokens, and composes the layout that fits.

``repair_slide`` sends a rendered slide's audit (overflow, overlaps, small
text, sparse canvas) back to the author once, with the previous HTML.

When a slide's numbers were computed by running code (``compute.py``), the
author, repair and review prompts carry them as ``SlideFacts``; the author
must use them verbatim. Without facts the prompts are unchanged.

``author_slide`` can also be told which problems a previous version had, so a
fresh attempt picks a different composition instead of patching the old one.
"""

from __future__ import annotations

from typing import Optional, Sequence

from pydantic import BaseModel, Field

from backend.authoring.compute import SlideFacts, facts_brief, facts_only
from backend.authoring.design import COLORS, CONTENT_H, SLIDE_W
from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, TextPart
from backend.llm.structured import generate_json

AUTHOR_ROLE = "author"


class AuthoredSlide(BaseModel):
    html: str


AUTHOR_SCHEMA = {"type": "object", "properties": {"html": {"type": "string"}}, "required": ["html"]}

AUTHOR_SYSTEM = (
    "You are an approachable, clear university professor who designs readable, well-paced lecture slides as HTML "
    "with inline SVG. Every slide teaches ONE clear idea cleanly with calm visual hierarchy, practical examples, "
    "and generous breathing room — never crammed or intimidating. Return only the JSON requested."
)

DESIGN_BRIEF = f"""CANVAS AND TECHNICAL RULES
- You write the inside of a {SLIDE_W}x{CONTENT_H}px box (the shell adds a 44px footer below it). Everything must fit
  inside that box: lay out with CSS grid/flex and fixed pixel sizes, give the root element
  `style="width:{SLIDE_W}px;height:{CONTENT_H}px"` and an outer padding of 44-64px. Nothing may overflow or be clipped.
- Output an HTML fragment only (no <html>, <head>, <body>). A <style> block is allowed. No <script>, no images,
  no external URLs or fonts.
- Design tokens (CSS variables already defined): --ink {COLORS["--ink"]}, --muted {COLORS["--muted"]}, --bg {COLORS["--bg"]}, --surface {COLORS["--surface"]},
  --line {COLORS["--line"]}, --accent {COLORS["--accent"]} (blue, the main idea), --accent-soft, --amber {COLORS["--amber"]}, --amber-soft,
  --indigo {COLORS["--indigo"]} (a green, for a second idea), --indigo-soft, --rose {COLORS["--rose"]} (errors/warnings), --rose-soft,
  --mark {COLORS["--mark"]} (a highlighter: put it behind at most ONE phrase or number per slide, the one to remember, with
  --ink text); fonts var(--sans), var(--serif) (headlines), var(--mono) (code). Use colour to encode meaning (one
  colour per idea, consistent across the slide), not decoration.
- Type scale: headline 46-54px in var(--serif), at most two lines; body 26-32px; diagram labels and table text at
  least 20px. NOTHING smaller than 20px as rendered. No tracked-out capitals and no label line above the headline.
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
- Clear focus & assertion-evidence: for teaching slides, state the takeaway headline and pair it with a clear
  visual + concise explanation. For `title`, `intro`, `overview`, `section_intro`, and `summary` slides, prioritize
  calm clarity, intuition, and orientation over cramming details.
- No template. Choose the layout this content needs: a welcoming big-picture opener, a chapter transition card with
  a guiding question, a large diagram with callouts, a two-column comparison, a simple toy example before general
  rules, a timeline, a recap built around one strong picture... Vary the composition from slide to slide.
- Balanced, readable canvas: aim for ~45-70% visual/content balance on core teaching slides and ~35-55% on intro,
  overview, section_intro, and summary slides. Leave clean whitespace so the slide is easy to scan and feels calm,
  not crammed.
- Text is crisp and functional: short phrases, plain language, concrete round numbers, units. Use clear orientation
  cues ('Overview', 'Where we are', 'Key takeaways', 'Pause & think: ...') whenever they help the student follow
  the progression. Keep running prose concise (~55-70 words max outside diagrams).
- Socratic scaffolding: on buildup slides, a small 'Pause & think' callout with one guiding question supports the
  Socratic method before the next slide reveals the answer.
- One picture leads. Give the main diagram, plot, table or worked line about two thirds of the canvas, drawn large
  directly on the page, and let the text sit beside or under it. The composition reaches the bottom of the box: no
  empty band taller than about 140px anywhere.
- Boxes are rare. Use one only for a thing that really is separate (a rule to keep, a warning). Never lay out a slide
  as a row of similar cards; use position, type size, a line or a table instead.
- Don't repeat the page number, chapter name or deck title: the shell's footer already has them.
- Clear hierarchy: one focal point, then supporting detail; align to a grid; generous, consistent gaps (24-40px).
"""

ROLE_IDEAS = {
    "title": "Deck title, welcoming hook question, and a clean visual of the scenario. Name the audience and the "
    "big idea in plain English without crowding.",
    "intro": "A gentle, welcoming introduction: an everyday analogy + simple intuition framing what this topic is "
    "really about before any heavy notation or rules.",
    "overview": "A clean roadmap of the lecture chapters showing how we ramp from simple basics to practical skills, "
    "plus the key outcomes the student will leave with.",
    "why": "Make the stakes concrete: the problem, what breaks without this idea, with easy round numbers and one "
    "clear visual of the pain.",
    "prerequisites": "What the student must already know, each with a brief 15-second refresher and one light visual "
    "or formula cue.",
    "objectives": "The objectives as practical outcomes the student will be able to do, and a visual roadmap of the "
    "chapters showing how they build progressively.",
    "section_intro": "Calm chapter transition: briefly recap where we just came from, state what this chapter solves "
    "in plain English, and leave a 'Pause & think' Socratic question to frame the coming slides.",
    "summary": "Calm end-of-chapter breathing room: 3-4 crisp takeaways connecting the main pieces, with one practical "
    "rule of thumb.",
    "worked_example": "Step-by-step with simple, round numbers; show each intermediate result clearly; highlight the "
    "final answer and what it means in practice.",
    "misconception": "Myth vs reality: the tempting wrong belief, why it is tempting, a clear counter-example that "
    "breaks it, and the right mental model.",
    "comparison": "A clean comparison making practical trade-offs visible (table or side-by-side) with a quick "
    "when-to-use-which verdict.",
    "derivation": "Only the essential steps justified in plain English; box the working result and explain what each "
    "term means practically.",
    "synthesis": "How the pieces connect in practice: a clean concept map or decision flow tying the chapters "
    "together.",
    "practice": "2-3 progressive problems (easy warm-up -> practical case) with the givens laid out clearly (no "
    "answers on the slide).",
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
    elif slide.role in ("objectives", "overview"):
        lines += ["Objectives:"] + [f"- {o}" for o in plan.objectives]
        lines += ["Chapters:"] + [f"- {c.title}: {c.why}" for c in plan.chapters]
    if slide.role in ROLE_IDEAS:
        lines.append(f"Ideas for this kind of slide (not a template): {ROLE_IDEAS[slide.role]}")
    return "\n".join(lines)


def _numbers_part(facts: Optional[SlideFacts]) -> list[str]:
    """The verified numbers as one prompt block, or nothing when the slide was not computed."""
    brief = facts_brief(facts) if facts is not None else ""
    return [brief] if brief else []


def author_prompt(
    plan: LecturePlan, index: int, facts: Optional[SlideFacts] = None, avoid: Sequence[str] = (), request: str = ""
) -> str:
    parts = [_deck_context(plan, index), _slide_brief(plan, plan.slides[index]), *_numbers_part(facts), DESIGN_BRIEF]
    if avoid:
        parts.append(
            f"A previous version of this slide failed review: {'; '.join(avoid)}. "
            "Choose a DIFFERENT composition; don't patch the old one."
        )
    if request.strip():  # a student's redo request, e.g. "simpler" or "use a different example"
        parts.append(f"The student asked: {request.strip()}")
    parts.append("Return JSON: {\"html\": \"<the slide fragment>\"}.")
    return "\n\n".join(parts)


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
    calm = slide.role in ("title", "intro", "overview", "section_intro", "summary")
    spacing_note = (
        " This is an orientation/summary slide, so generous whitespace and calm hierarchy are intentional — only "
        "flag blank/broken areas, not clean breathing room."
        if calm
        else " Flag large awkward empty blocks only if the slide looks unfinished or unbalanced."
    )
    # Only the values are shown here: the reviewer checks the slide's numbers against them, not the plot points.
    computed = (
        f"These numbers were computed by code: {facts_only(facts)}. List any number on the slide that contradicts "
        "them as a problem. "
        if facts is not None and facts.facts
        else ""
    )
    return (
        f"This is slide {index + 1} (role: {slide.role}) of a lecture on \"{plan.title}\", rendered exactly as "
        f"students will see it. Its headline: \"{slide.headline}\". It should show: {slide.visual}\n\n"
        "Review it like a careful educator and designer before a lecture. List concrete defects: text "
        "overlapping other text, lines, arrows or shapes; labels spilling out of their boxes or cut off at an "
        "edge; arrows that point at nothing or the wrong thing; text too small to read; cramped walls of text;"
        + spacing_note
        + " Anything factually or numerically wrong on the slide; or a visual that does not match its label. "
        + computed
        + "Say exactly where each defect is (which label, which box). "
        "pass=true when nothing needs fixing. fix: concrete edits to make, in one paragraph."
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
) -> str:
    result = await generate_json(
        router, AUTHOR_ROLE, [TextPart(text=author_prompt(plan, index, facts, avoid, request))], AUTHOR_SCHEMA,
        AuthoredSlide,
        system=AUTHOR_SYSTEM, purpose="deck.author",
    )
    return result.html


async def repair_slide(
    router: ModelRouter, plan: LecturePlan, index: int, html: str, issues: list[str], png: Optional[bytes] = None,
    facts: Optional[SlideFacts] = None,
) -> str:
    """One revision of a slide whose render failed the layout audit."""
    parts: list = [TextPart(text="\n\n".join([
        _deck_context(plan, index),
        _slide_brief(plan, plan.slides[index]),
        *_numbers_part(facts),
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
