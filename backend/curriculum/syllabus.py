"""Build ProjectState.syllabus from the deck's slide text.

The model proposes chapters (title, slide span, summary, key concepts); then
``normalize_chapters`` repairs the spans deterministically so the result
always covers every slide exactly once, in order, whatever the model returned.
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
from backend.state.models import Depth, SyllabusNode

MAX_SLIDE_CHARS = 600  # per slide, to keep long decks within one request
MAX_KEY_CONCEPTS = 8


class ProposedChapter(BaseModel):
    title: str
    first_slide: int  # 1-based, as shown to the model
    last_slide: int
    summary: str = ""
    key_concepts: list[str] = Field(default_factory=list)


class ProposedSyllabus(BaseModel):
    chapters: list[ProposedChapter]


SCHEMA = {
    "type": "object",
    "properties": {
        "chapters": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "first_slide": {"type": "integer"},
                    "last_slide": {"type": "integer"},
                    "summary": {"type": "string"},
                    "key_concepts": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["title", "first_slide", "last_slide", "summary", "key_concepts"],
            },
        }
    },
    "required": ["chapters"],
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
) -> list[SyllabusNode]:
    proposed = await generate_json(
        router,
        "scribe_fast",
        [TextPart(text=prompts.syllabus_prompt(title, len(slides), deck_outline(slides)))],
        SCHEMA,
        ProposedSyllabus,
        system=prompts.CURRICULUM_SYSTEM,
        purpose="curriculum.syllabus",
    )
    return normalize_chapters(proposed.chapters, len(slides), depth)
