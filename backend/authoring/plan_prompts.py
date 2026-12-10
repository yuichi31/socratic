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
        arc="Open with role `title` (deck title, the hook and why it matters on one slide), then role "
        "`prerequisites` (assumed knowledge and the objectives together). Close with role `practice` that also "
        "pulls the ideas together. Include one `worked_example`; a `misconception` slide only if it earns its place.",
        scope="A focused lecture on the essential idea and how to use it. Ground it in one real-world case that runs "
        "through the hook and the worked example.",
    ),
    "medium": LengthSpec(
        10, 20, (3, 4),
        arc="Open with these slides in order: role `title` (deck title plus the hook question), role `why`, role "
        "`prerequisites` (recap of the assumed knowledge), role `objectives` (objectives plus a roadmap of the "
        "chapters). Close with a `synthesis` slide (how the pieces connect) and a `practice` slide (2-3 problems of "
        "rising difficulty). Include at least one `worked_example` and one `misconception` slide.",
        scope="A full lecture. Give the surrounding context a professor would: where the idea came from and what "
        "problem forced it, and where it sits among neighbouring ideas. Use at least two real-world examples or "
        "case studies (named systems, companies, experiments or incidents), plus an `application` slide.",
    ),
    "long": LengthSpec(
        20, 30, (4, 6),
        arc="Open with these slides in order: role `title` (deck title plus the hook question), role `why`, role "
        "`prerequisites` (recap of the assumed knowledge), role `objectives` (objectives plus a roadmap of the "
        "chapters). Close with a `synthesis` slide (how the pieces connect) and a `practice` slide (2-3 problems of "
        "rising difficulty). Include a `worked_example` in most chapters and at least two `misconception` slides.",
        scope="A long-form lecture, the way a great professor teaches a double session. Build the full context: the "
        "history and the people or failures behind the idea, the alternatives it beat and why, connections to "
        "neighbouring fields, its limits and what replaced or extends it, and open problems. Every chapter gets at "
        "least one real-world case study (named systems, companies, experiments, incidents or datasets) and an "
        "`application` or `comparison` slide.",
    ),
}

PLAN_SYSTEM = (
    "You are an award-winning university professor designing one lecture for a single student. "
    "You plan backwards from what the student must be able to do, and forwards from what they already know. "
    "You are precise, concrete and technically correct; you prefer real numbers, real systems and worked cases "
    "over generic statements. You lecture like a person: you tell where ideas came from, connect them to the "
    "world the student lives in, and anticipate where they will get confused. Return only the JSON requested."
)

DEPTH_STYLE = {
    "intuition": "intuition: mental models, analogies and concrete cases; light notation, no proofs",
    "implementation": "implementation: how it is built and used; algorithms, data structures, code-level detail, "
    "real numbers and trade-offs",
    "math": "math: definitions, derivations and formulas with every symbol explained; complexity and proofs "
    "where they matter",
}

REAL_WORLD = (
    "REAL WORLD: ground every abstract idea in something real: named systems, products, companies, experiments, "
    "historical episodes or incidents, with real figures where you know them. Never invent statistics or attribute "
    "made-up facts to real organisations; when you need illustrative numbers, use round hypothetical ones and say "
    "they are illustrative."
)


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
        parts += ["", f"STUDENT'S REQUEST: {prompt.strip()[:2000]}"]
    return parts


def outline_prompt(prompt: str, notes: str, depth: Depth, length: LectureLength) -> str:
    spec = LENGTHS[length]
    parts = [
        f"Design a {length} lecture of {spec.min_slides}-{spec.max_slides} slides at {DEPTH_STYLE.get(depth, depth)} "
        "depth. Choose the exact number the material needs within that range. This step is the OUTLINE: the "
        "framing, the chapters, and one line per slide. Each chapter's slides are written in detail afterwards.",
        f"SCOPE: {spec.scope}",
        REAL_WORLD,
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
        f"4. CHAPTERS: {spec.chapters[0]}-{spec.chapters[1]} chapters in teaching order, each with its own why, 2-3 "
        "objectives, the prerequisites it uses, the misconceptions students typically bring to it, and 3-8 key "
        "concepts (exact technical terms).",
        "5. SLIDES: the narrative goes familiar -> new: motivate, recall what is needed, build the idea, show how "
        "it works, apply it to a worked case with real numbers, confront a misconception, then synthesize. "
        + spec.arc,
        "",
        "For every slide give only:",
        "- chapter: the 1-based chapter it belongs to; chapters are contiguous and in order.",
        "- role: its job in the lecture.",
        "- headline: an ASSERTION, a full sentence stating the claim this slide proves (for example 'A cache only "
        "pays off when the hit rate beats the cost of a miss'), never a topic label like 'Cache hit rate'. At most "
        "95 characters so it fits on two lines.",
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
        REAL_WORLD,
        "",
        f"CHAPTER {chapter_number}: {chapter.title}",
        f"Why: {chapter.why}",
        f"Objectives: {'; '.join(chapter.objectives)}",
        f"Misconceptions students bring: {'; '.join(chapter.misconceptions)}",
        f"Key concepts: {', '.join(chapter.key_concepts)}",
        "",
        f"The whole lecture (write the {len(mine)} slides marked >>, in order; the rest is context so you can "
        "connect back and set up what comes next):",
        lines,
        "",
        f"Return exactly {len(mine)} slides, in order. For every slide:",
        "- headline: keep the outline's assertion (you may sharpen it; at most 95 characters).",
        "- key_message: the one sentence the student must take away.",
        "- content: 3-7 items of substance the slide must carry: definitions, mechanisms, steps, numbers, "
        "formulas (LaTeX between $...$), comparisons, edge cases. Specific, not generic. Slides are dense with "
        "meaning; no filler.",
        "- visual: the specific visual that carries the evidence and what it encodes (for example 'timeline of a "
        "read: client -> cache miss -> DB -> fill, with latency of each hop in ms'; 'table comparing 3 eviction "
        "policies on 4 criteria'; 'plot of hit rate vs cache size showing diminishing returns'). Choose the form "
        "that fits the idea: diagram, flow, timeline, table, plot, annotated equation, code, before/after, "
        "matrix, map. Vary forms from slide to slide. A title slide's visual is an evocative illustration of the hook.",
        "- talk_track: 2-4 points the professor SAYS that are not on the slide: the intuition, a story or real-world "
        "episode, where students go wrong, how this connects to what came before.",
        "- check_question / check_answer: one question that tests understanding of this slide (predict, explain "
        "why, spot the flaw), with the expected answer, computed and checked. Empty only for a title slide.",
        "- misconception: the wrong belief this slide guards against, if any.",
    ]
    return "\n".join(parts + _sources(prompt, notes))
