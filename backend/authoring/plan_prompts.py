"""What the lecture planner is told: lengths, depth styles, and the two planning prompts.

Planning is two steps (see ``plan.py``): an outline of the whole lecture, then
each chapter's slides written in detail, in parallel. Keeping the text here
lets ``plan.py`` stay about structure and validation.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from backend.state.models import Depth

if TYPE_CHECKING:
    from backend.authoring.plan import LectureOutline

LectureLength = Literal["short", "medium", "long"]

FIGURE_MENU = (
    "Figures: plot (one quantity against another), bars (amounts), dots (a share of a crowd), flow (a process or system), "
    "sequence (who tells whom), tree (decisions, probabilities, recursion), timeline, cells (things in a row: tokens, an "
    "array), grid (a matrix), table, equation (a formula, its parts explained), steps (a calculation, line by line), "
    "versus (two sides), code, number (one figure that matters), points (a short list), route (the chapters), drawing "
    "(geometry, anatomy)."
)
HEADLINE_MAX_CHARS = 70  # about ten words
# The slide-writing rules the planner and the one-off extra slide (``extra_slides``) both follow.
HEADLINE_RULE = (
    f"- headline: a plain sentence of 5 to 10 words (at most {HEADLINE_MAX_CHARS} characters) that says what is true, "
    "sentence case, no colon: 'A cache pays off once most reads hit it', not 'Overview of caching trade-offs'. "
    "Never open with Demystifying, Understanding, Introduction to or Summary of. "
    "Numbers are digits ($2, 80%), here and in every other field."
)
CONTENT_RULE = (
    "- content: 2-4 facts, numbers or steps the figure needs, one short line each. Everything else belongs in talk_track."
)
VISUAL_RULE = (
    "- visual: one figure and exactly what it shows, in a sentence, with the quantities or parts in it. " + FIGURE_MENU
)


@dataclass(frozen=True)
class LengthSpec:
    min_slides: int
    max_slides: int
    chapters: tuple[int, int]
    arc: str  # how the lecture opens and closes at this length
    scope: str  # how much surrounding context and how many real-world cases


LENGTHS: dict[str, LengthSpec] = {
    "short": LengthSpec(
        5, 10, (2, 3),
        arc="Open with `title`, then go straight into an `intro` that shows the idea in one familiar situation. Teach the "
        "core idea on a tiny example, then one `worked_example` with real numbers and one `misconception`. Close with "
        "`summary` and `practice`. No `overview` and no `section_intro`: a lecture this short needs neither.",
        scope="A focused, approachable lecture on the practical core 80-90% of practitioners actually need. Skip obscure "
        "theory and rare edge cases. Ground it in one clear, concrete real-world example that carries from the intro "
        "through the worked example.",
    ),
    "medium": LengthSpec(
        10, 20, (3, 4),
        arc="Open with `title`, `intro` (the idea in one familiar situation), `why`, and `overview` (the chapters as a "
        "path). Open each later chapter with a `section_intro` that asks one question. Go from a tiny example to the working "
        "model, one `worked_example`, one `misconception`, then `synthesis`, `summary` and `practice`. `prerequisites` only "
        "if something has to be recalled first.",
        scope="A well-paced lecture covering the 80/20 functional core that working practitioners actually use. "
        "Introduce concepts one step at a time. Use "
        "two relatable real-world examples (named systems, products, or intuitive scenarios) plus an `application` "
        "slide, skipping niche academic formalism.",
    ),
    "long": LengthSpec(
        20, 30, (4, 6),
        arc="Open with `title`, `intro` (the idea in one familiar situation), `why`, `prerequisites`, and `overview` (the "
        "chapters as a path). Open each later chapter with a `section_intro` that asks one question, and close the big ones "
        "with a `summary`. Each chapter goes from intuition to mechanics to a `worked_example` or `misconception`; the "
        "lecture ends with `synthesis` and `practice`.",
        scope="A thorough, well-paced lecture that still respects the student's energy. Include practical background "
        "(brief history of why today's standard approach beat older alternatives, where it connects to adjacent tools, "
        "and common practical limits), plus a grounded real-world case study and `application` or `comparison` slide "
        "per chapter — while staying focused on functional knowledge 80-90% of practitioners care about rather than "
        "esoteric trivia.",
    ),
}

PLAN_SYSTEM = (
    "You are an approachable, experienced university professor designing a humane, well-paced lecture for one "
    "student. You build progressively from simple intuition and toy examples up to functional real-world competence, "
    "always teaching the 80/20 practical core that 80-90% of people actually use rather than flexing obscure trivia. "
    "You make students predict before they see, and you never use two sentences where one will do. Return only the JSON requested."
)

DEPTH_STYLE = {
    "intuition": "intuition: plain-English mental models, everyday analogies, toy examples, light notation, no proofs",
    "implementation": "implementation: practical working mechanics — how practitioners actually build and use it "
    "(core workflows, standard configs, real trade-offs with small round numbers); skip obscure compiler flags or "
    "niche micro-optimizations",
    "math": "math: essential functional formulas with every symbol explained simply and checked on easy numbers "
    "first; keep only derivations that build working intuition and skip pedantic lemmas or rare corner proofs",
}

PACING_AND_DEPTH = (
    "PACING AND PRACTICALITY (important):\n"
    "- 80/20 RULE: Teach the functional core that 80-90% of practitioners in the field actually use and care about. "
    "Explicitly avoid niche edge cases, obscure academic rabbit holes, or overly specialized details unless essential.\n"
    "- GRADUAL DIFFICULTY PROGRESSION: Ramp gently from easy -> medium -> working practitioner. Never jump straight "
    "into heavy mechanics. Start with a warm introduction and plain-English mental model, then a tiny toy example "
    "(small numbers), then the general mechanism, then practical trade-offs. Add only ONE new idea per slide.\n"
    "- PREDICT, THEN SEE: put the question before the slide that answers it, so the student commits to a guess first.\n"
    "- FEW WORDS: slides show, the tutor talks. Every line you write must earn its place; never say a thing twice."
)

REAL_WORLD = (
    "REAL WORLD: ground ideas in recognizable systems, products, or intuitive practical scenarios with concrete "
    "numbers. Never invent statistics or attribute made-up facts to real organisations; when you need illustrative "
    "numbers, keep them small and round and say they are illustrative."
)


MAX_REQUEST_CHARS = 2000  # of the student's request that reaches the planner
MAX_STUDENT_CHARS = 700


def request_with_student(prompt: str, student: str, record: str = "") -> str:
    """The request the planner sees, with what the opening conversation learned about the student
    (``curriculum/intake.py``) placed first so a long request can't push it past MAX_REQUEST_CHARS.
    ``record`` is how they did in their other topics (``knowledge/graph.py``)."""
    student = " ".join(student.split())[:MAX_STUDENT_CHARS]
    if record:
        prompt = (f"[The student's record in other topics. Where one of these comes up, build on it instead of teaching it "
                  f"again, and ignore the rest: {record}]\n{prompt.strip()}")
    if not student:
        return prompt
    return (
        f"[About this student: {student} Start from what they already have right, spend the most time on the gaps "
        f"named here, and don't teach what they showed they know beyond a one-line reminder.]\n{prompt.strip()}"
    ).strip()


def _sources(prompt: str, notes: str) -> list[str]:
    parts: list[str] = []
    if notes.strip():
        parts += [
            "",
            "SOURCE NOTES (the student's own material). Cover everything important in them, in a sensible teaching "
            "order, and keep their terminology. Add the why, prerequisites, objectives, worked example and "
            "misconceptions a professor would add; correct anything that is wrong and say so in the talk track.",
            notes.strip()[:16000],
        ]
    if prompt.strip():
        parts += ["", f"STUDENT'S REQUEST: {prompt.strip()[:MAX_REQUEST_CHARS]}"]
    return parts


def outline_prompt(prompt: str, notes: str, depth: Depth, length: LectureLength) -> str:
    spec = LENGTHS[length]
    parts = [
        f"Design a {length} lecture of {spec.min_slides}-{spec.max_slides} slides at {DEPTH_STYLE.get(depth, depth)} "
        "depth. Use as few slides as the idea allows. This step is the OUTLINE: "
        "the framing, the chapters, and one line per slide. Each chapter's slides are written in detail afterwards.",
        f"SCOPE: {spec.scope}",
        PACING_AND_DEPTH,
        REAL_WORLD,
        "Give it a title and a short_title of at most 40 characters (used in slide footers).",
        "",
        "Think like a caring, practical professor:",
        "1. WHY: what concrete problem does this topic solve, and what goes wrong without it? Write `why` as 2-3 "
        "relatable sentences, and a `hook`: a concrete, intuitive scenario or question that opens the lecture.",
        "2. ASSUMED KNOWLEDGE: list the 2-5 prerequisites the lecture builds on. For each: why this lecture needs "
        "it, a one-sentence refresher, and one approachable check question.",
        "3. OBJECTIVES: 3-5 realistic, measurable outcomes starting with a verb (explain, estimate, build, choose, "
        "diagnose...). No 'understand' or 'learn about'.",
        "4. EXAMPLE: the one concrete case the whole lecture keeps using, so its numbers agree from slide to slide. `story`: "
        "one sentence with small round numbers. `values`: its quantities, each with a short id, a label, a number and a "
        "format ('$0', '1%', '0 ms'); percentages as 7, not 0.07. Give `min`, `max` and `step` to the one or two values "
        "whose change is the point of the lecture: the student will move them on the slides.  `formulas`: how the results follow, e.g. "
        "'price(r) = sum(t,1,n, c/(1+r/100)^t) + 1000/(1+r/100)^n' (allowed: + - * / ^, sum(i,from,to,term), exp, ln, sqrt, "
        "min, max, ncdf, and other values by id). Use the formula the field really uses, not a shortcut that gives other numbers "
        "(a bond has a maturity; it is not a perpetuity). Leave values and formulas empty when the topic has no numbers.",
        f"5. CHAPTERS: {spec.chapters[0]}-{spec.chapters[1]} chapters ordered strictly from easiest fundamentals to "
        "practical application, each with its own why, 2-3 objectives, the prerequisites it uses, the misconceptions "
        "students typically bring to it, and 3-8 key concepts (exact technical terms).",
        "6. SLIDES: one idea each. " + spec.arc,
        "7. FIGURES: every slide is carried by one. " + FIGURE_MENU + " Choose them for the whole lecture together:",
        "   - Find the centrepiece: the one relation or mechanism that IS the topic (price against rate, false alarms among a "
        "crowd, the attention grid). It comes early, as something the student can move or take apart, and returns later with "
        "one thing changed.",
        "   - plot, dots, bars and grid are alive: the student moves a value and they answer. When the topic has quantities, "
        "at least a third of the slides use them, driven by the example's formulas.",
        "   - A worked_example uses steps or a plot. `versus` at most once in the lecture, for the misconception. `points` "
        "only for summary, objectives, prerequisites and practice. `equation` and `table` at most twice each. `number` once.",
        "",
        "For every slide give only:",
        "- chapter: the 1-based chapter it belongs to; chapters are contiguous and in order.",
        "- role: its job in the lecture.",
        "- figure: the kind that carries it, from the list above.",
        HEADLINE_RULE,
        "- recap_after: true on the last slide of every chapter, and inside a chapter longer than 8 slides after "
        "the slide that closes a natural unit (every 4-8 slides). The student gets a short recap quiz there.",
    ]
    return "\n".join(parts + _sources(prompt, notes))


def chapter_prompt(outline: "LectureOutline", chapter_number: int, prompt: str, notes: str, depth: Depth,
                   length: LectureLength) -> str:
    chapter = outline.chapters[chapter_number - 1]
    mine = [i for i, s in enumerate(outline.slides) if s.chapter == chapter_number]
    lines = "\n".join(
        f"{'>>' if i in mine else '  '} {i + 1}. [ch {s.chapter}, {s.role}, {s.figure or 'figure: you choose, not versus or points'}] "
        f"{s.headline}"
        for i, s in enumerate(outline.slides)
    )
    prereqs = "; ".join(p.concept for p in outline.prerequisites)
    parts = [
        f"You are writing chapter {chapter_number} of the lecture \"{outline.title}\" ({length}, "
        f"{DEPTH_STYLE.get(depth, depth)} depth).",
        f"Audience: {outline.audience}",
        f"Big idea: {outline.big_idea}",
        f"Why it matters: {outline.why}",
        f"Hook: {outline.hook}",
        f"Assumed knowledge: {prereqs}",
        *([f"The lecture's example (use it, with its numbers): {outline.example.story} "
           f"Formulas: {'; '.join(outline.example.formulas) or 'none'}"] if outline.example and outline.example.story else []),
        f"SCOPE: {LENGTHS[length].scope}",
        PACING_AND_DEPTH,
        REAL_WORLD,
        "",
        f"CHAPTER {chapter_number}: {chapter.title}",
        f"Why: {chapter.why}",
        f"Objectives: {'; '.join(chapter.objectives)}",
        f"Misconceptions students bring: {'; '.join(chapter.misconceptions)}",
        f"Key concepts: {', '.join(chapter.key_concepts)}",
        "",
        f"The whole lecture (write the {len(mine)} slides marked >>, in order; the rest is context so you can "
        "connect smoothly from what came before and prepare for what comes next):",
        lines,
        "",
        f"Return exactly {len(mine)} slides, in order. For every slide:",
        HEADLINE_RULE,
        "- key_message: what the student must get from this slide, in one sentence of at most 18 words.",
        CONTENT_RULE,
        VISUAL_RULE + " Use the kind given in the outline.",
        "- talk_track: 2-3 short points the professor SAYS that are not on the slide: the bridge from the previous slide, "
        "an analogy, where this shows up in practice.",
        "- check_question / check_answer: one question of at most 18 words that makes the student predict or explain, with "
        "its answer checked. Empty only for `title`.",
        "- misconception: the tempting wrong belief this slide helps prevent, if any.",
    ]
    return "\n".join(parts + _sources(prompt, notes))
