"""Build ProjectState.syllabus (and the course brief) from an uploaded deck's slide text.

The model reads the deck the way a professor preparing to teach it would:
why the topic matters, what it assumes the student already knows (with a
refresher and a check question for each), what the student should be able to
do afterwards, and, per chapter, its own why, objectives, prerequisites and
the misconceptions students typically bring. ``normalize_chapters`` then
repairs the slide spans deterministically so the chapters always cover every
slide exactly once, in order, whatever the model returned.

One call on ``deep_grader``: it runs once per deck and frames every session.
"""

from __future__ import annotations

from typing import Sequence

from pydantic import BaseModel, Field

from backend.curriculum import prompts
from backend.curriculum.progress import sync_chapter_concepts
from backend.ingestion.slides import Slide
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import CourseBrief, Depth, SyllabusNode

MAX_SLIDE_CHARS = 600  # per slide, to keep long decks within one request
MAX_KEY_CONCEPTS = 8
SYLLABUS_ROLE = "deep_grader"


class ProposedChapter(BaseModel):
    title: str
    first_slide: int  # 1-based, as shown to the model
    last_slide: int
    summary: str = ""
    key_concepts: list[str] = Field(default_factory=list)
    why: str = ""
    objectives: list[str] = Field(default_factory=list)
    prerequisites: list[str] = Field(default_factory=list)
    misconceptions: list[str] = Field(default_factory=list)
    recap_after: list[int] = Field(default_factory=list)  # 1-based slides inside long chapters to pause after


class ProposedSyllabus(BaseModel):
    brief: CourseBrief = Field(default_factory=CourseBrief)
    chapters: list[ProposedChapter]


_STR = {"type": "string"}
_STRS = {"type": "array", "items": _STR}

SCHEMA = {
    "type": "object",
    "properties": {
        "brief": {
            "type": "object",
            "properties": {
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
            },
            "required": ["audience", "big_idea", "why", "hook", "prerequisites", "objectives"],
        },
        "chapters": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": _STR,
                    "first_slide": {"type": "integer"},
                    "last_slide": {"type": "integer"},
                    "summary": _STR,
                    "key_concepts": _STRS,
                    "why": _STR,
                    "objectives": _STRS,
                    "prerequisites": _STRS,
                    "misconceptions": _STRS,
                    "recap_after": {"type": "array", "items": {"type": "integer"}},
                },
                "required": ["title", "first_slide", "last_slide", "summary", "key_concepts", "why", "objectives",
                             "prerequisites", "misconceptions"],
            },
        },
    },
    "required": ["brief", "chapters"],
}


def normalize_chapters(
    proposed: Sequence[ProposedChapter], total_slides: int, depth: Depth = "intuition"
) -> list[SyllabusNode]:
    """Turn the model's 1-based spans into contiguous, non-overlapping 0-based chapters.

    Chapters are ordered by first slide. Each chapter starts where the model said
    (clamped, and never before the previous chapter's start + 1) and ends just
    before the next chapter starts. The first chapter starts at slide 0 and the
    last ends at the final slide, so gaps and overlaps disappear. Chapters left
    with no slides are dropped.
    """
    if total_slides <= 0:
        return []
    ordered = sorted(proposed, key=lambda c: c.first_slide)
    starts: list[int] = []
    kept: list[ProposedChapter] = []
    for chapter in ordered:
        start = min(max(chapter.first_slide - 1, 0), total_slides - 1)
        if starts and start <= starts[-1]:
            continue  # duplicate start: the earlier chapter keeps it
        starts.append(start)
        kept.append(chapter)
    if not kept:
        kept = [ProposedChapter(title="Whole deck", first_slide=1, last_slide=total_slides)]
        starts = [0]
    starts[0] = 0
    nodes = []
    for i, chapter in enumerate(kept):
        end = starts[i + 1] - 1 if i + 1 < len(kept) else total_slides - 1
        node = SyllabusNode(
            chapter_id=f"ch_{i + 1}",
            title=chapter.title.strip() or f"Chapter {i + 1}",
            slide_range=(starts[i], end),
            depth=depth,
            summary=chapter.summary.strip(),
            key_concepts=[k.strip() for k in chapter.key_concepts if k.strip()][:MAX_KEY_CONCEPTS],
            why=chapter.why.strip(),
            objectives=[o.strip() for o in chapter.objectives if o.strip()][:5],
            prerequisites=[q.strip() for q in chapter.prerequisites if q.strip()][:6],
            misconceptions=[m.strip() for m in chapter.misconceptions if m.strip()][:5],
            recap_after=[n - 1 for n in chapter.recap_after],  # normalized by SyllabusNode
        )
        sync_chapter_concepts(node)
        nodes.append(node)
    return nodes


def deck_outline(slides: Sequence[Slide]) -> str:
    return "\n\n".join(
        f"[Slide {s.index + 1}]\n{s.text.strip()[:MAX_SLIDE_CHARS] or '(no text: image-only slide)'}" for s in slides
    )


async def generate_syllabus(
    router: ModelRouter, title: str, slides: Sequence[Slide], depth: Depth = "intuition"
) -> tuple[list[SyllabusNode], CourseBrief]:
    """Chapters (normalized to cover every slide) and the course brief for an uploaded deck."""
    proposed = await generate_json(
        router,
        SYLLABUS_ROLE,
        [TextPart(text=prompts.syllabus_prompt(title, len(slides), deck_outline(slides)))],
        SCHEMA,
        ProposedSyllabus,
        system=prompts.SYLLABUS_SYSTEM,
        purpose="curriculum.syllabus",
    )
    brief = proposed.brief
    brief.prerequisites = [p for p in brief.prerequisites if p.concept.strip()][:6]
    brief.objectives = [o for o in brief.objectives if o.strip()][:6]
    return normalize_chapters(proposed.chapters, len(slides), depth), brief
