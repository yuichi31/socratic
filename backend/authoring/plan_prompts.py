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

HEADLINE_MAX_CHARS = 95  # a headline is a sentence the slide proves, not a title that fills the slide
# The slide-writing rules the planner and the one-off extra slide (``extra_slides``) both follow.
HEADLINE_RULE = (
    f"- headline: a clear takeaway headline at most {HEADLINE_MAX_CHARS} characters. For teaching/worked/comparison "
    "slides write an ASSERTION claim ('A cache pays off once the hit rate beats the miss penalty'); for `title`, "
    "`intro`, `overview`, `section_intro`, and `summary` slides use an inviting orientation or summary headline."
)
CONTENT_RULE = (
    "- content: 3-5 focused points teaching ONE clear idea per slide: intuitive definitions, simple toy numbers, "
    "practical steps, key formulas (LaTeX between $...$), or clear takeaways. Give `intro`, `overview`, "
    "`section_intro`, and `summary` slides calm breathing room — roadmap points, big-picture takeaways, or a "
    "Socratic 'Pause & think' question instead of cramming."
)
VISUAL_RULE = (
    "- visual: the clearest visual for this slide's pace (for `intro`/`overview`/`section_intro`/`summary`: a clean "
    "roadmap, 3-box summary grid, before/after contrast, or simple intuition sketch; for core slides: flow, "
    "timeline, small table, plot with round numbers, annotated equation, or worked trace). Vary forms across slides."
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
        arc="Open with `title` (topic, welcoming hook and why it matters), then `intro` (plain-English overview + "
        "everyday analogy), then `overview` (prerequisites, objectives and a short roadmap). Teach the core idea gently "
        "starting with a tiny toy example before one practical `worked_example`. Close with a `summary` slide and "
        "`practice`.",
        scope="A focused, approachable lecture on the practical core 80-90% of practitioners actually need. Skip obscure "
        "theory and rare edge cases. Ground it in one clear, concrete real-world example that carries from the intro "
        "through the worked example.",
    ),
    "medium": LengthSpec(
        10, 20, (3, 4),
        arc="Open warmly with `title`, `intro` (plain-English big picture and relatable analogy), `why`, "
        "`prerequisites` (light refresher), and `overview` (objectives + chapter roadmap). Open subsequent chapters "
        "with a calm `section_intro` slide that poses a Socratic guiding question, and close major chapters with a "
        "`summary` takeaway slide. Ramp gently from an easy toy example -> core working model -> one practical "
        "`worked_example` -> one `misconception` slide -> `synthesis` and `practice`.",
        scope="A well-paced lecture covering the 80/20 functional core that working practitioners actually use. "
        "Introduce concepts one step at a time with breathing room instead of cramming everything into dense slides. Use "
        "two relatable real-world examples (named systems, products, or intuitive scenarios) plus an `application` "
        "slide, skipping niche academic formalism.",
    ),
    "long": LengthSpec(
        20, 30, (4, 6),
        arc="Open warmly with `title`, `intro` (plain-English big picture and analogy), `why`, `prerequisites`, and "
        "`overview` (objectives + chapter roadmap). Open later chapters with a calm `section_intro` transition (with a "
        "Socratic guiding question) and end major chapters with a `summary` takeaway slide. Build gradually from simple "
        "intuition -> core mechanics -> `worked_example` and `misconception` slides -> `synthesis` and `practice`.",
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
    "You give students clear overviews, calm section transitions, Socratic pause-and-think moments, and summaries so "
    "nothing feels rushed or overwhelming. Return only the JSON requested."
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
    "- SOCRATIC SCAFFOLDING & BREATHING ROOM: Include clear overviews upfront, calm `section_intro` transitions "
    "entering new chapters, and `summary` slides wrapping up chapters. On buildup slides, pose a light Socratic "
    "guiding question so the student predicts or reflects before seeing the answer. Calm orientation and recap slides "
    "make a lecture usable, never bloated."
)

REAL_WORLD = (
    "REAL WORLD: ground ideas in recognizable systems, products, or intuitive practical scenarios with concrete "
    "numbers. Never invent statistics or attribute made-up facts to real organisations; when you need illustrative "
    "numbers, keep them small and round and say they are illustrative."
)


MAX_REQUEST_CHARS = 2000  # of the student's request that reaches the planner
MAX_STUDENT_CHARS = 700


def request_with_student(prompt: str, student: str) -> str:
    """The request the planner sees, with what the opening conversation learned about the student
    (``curriculum/intake.py``) placed first so a long request can't push it past MAX_REQUEST_CHARS."""
    student = " ".join(student.split())[:MAX_STUDENT_CHARS]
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
        "depth. Choose a comfortable number of slides so every step has room to breathe. This step is the OUTLINE: "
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
        "it, a gentle 15-second refresher, and one approachable check question.",
        "3. OBJECTIVES: 3-5 realistic, measurable outcomes starting with a verb (explain, estimate, build, choose, "
        "diagnose...). No 'understand' or 'learn about'.",
        f"4. CHAPTERS: {spec.chapters[0]}-{spec.chapters[1]} chapters ordered strictly from easiest fundamentals to "
        "practical application, each with its own why, 2-3 objectives, the prerequisites it uses, the misconceptions "
        "students typically bring to it, and 3-8 key concepts (exact technical terms).",
        "5. SLIDES: ease the student in! Warm orientation (intro & overview) -> gentle toy example -> step-by-step "
        "building -> practical worked case -> misconception check -> chapter summaries and final synthesis. "
        + spec.arc,
        "",
        "For every slide give only:",
        "- chapter: the 1-based chapter it belongs to; chapters are contiguous and in order.",
        "- role: its job in the lecture (use `intro`, `overview`, `section_intro`, and `summary` generously for "
        "orientation and breathing room).",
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
        f"{'>>' if i in mine else '  '} {i + 1}. [ch {s.chapter}, {s.role}] {s.headline}"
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
        "- headline: keep the outline's headline (you may sharpen it; at most 95 characters).",
        "- key_message: the one memorable takeaway sentence from this slide.",
        CONTENT_RULE,
        VISUAL_RULE,
        "- talk_track: 2-4 conversational points the professor SAYS that are not on the slide: a gentle bridge from "
        "the previous slide, an everyday analogy, practical industry context, or a Socratic follow-up prompt.",
        "- check_question / check_answer: one friendly Socratic check question on what this slide builds (predict, "
        "spot why, sanity-check a simple number), with the expected answer checked. Empty only for `title`.",
        "- misconception: the tempting wrong belief this slide helps prevent, if any.",
    ]
    return "\n".join(parts + _sources(prompt, notes))
