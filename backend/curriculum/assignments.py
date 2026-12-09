"""Generate chapter checkpoints and the final exam.

The model fills a flat item schema; ``build_items`` turns that into validated
AssignmentItems, drops malformed ones, orders them by difficulty, and checks
the mix the spec asks for. Structural rules live here, not in the prompt.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional, Sequence

from pydantic import BaseModel, Field, ValidationError

from backend.curriculum import prompts
from backend.curriculum.models import Assignment, AssignmentItem, Blank
from backend.ingestion.slides import Slide
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import StructuredOutputError, generate_json
from backend.state.models import ProjectState, SyllabusNode

MIN_ITEMS = 3
MAX_ITEMS = 6
MAX_EXAM_MISCONCEPTIONS = 3
MAX_CHAPTER_CHARS = 8000


class GeneratedBlank(BaseModel):
    answer: str
    accept: list[str] = Field(default_factory=list)


class GeneratedItem(BaseModel):
    kind: str
    prompt: str
    difficulty: int = 1
    rubric: str = ""
    template: str = ""
    blanks: list[GeneratedBlank] = Field(default_factory=list)
    code: bool = False


class GeneratedAssignment(BaseModel):
    title: str
    items: list[GeneratedItem]


SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["short_answer", "fill_blank", "whiteboard", "teach_back"]},
                    "prompt": {"type": "string"},
                    "difficulty": {"type": "integer", "minimum": 1, "maximum": 3},
                    "rubric": {"type": "string"},
                    "template": {"type": "string"},
                    "blanks": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {"answer": {"type": "string"}, "accept": {"type": "array", "items": {"type": "string"}}},
                            "required": ["answer"],
                        },
                    },
                    "code": {"type": "boolean"},
                },
                "required": ["kind", "prompt", "difficulty"],
            },
        },
    },
    "required": ["title", "items"],
}


class AssignmentGenerationError(RuntimeError):
    pass


def build_items(generated: Sequence[GeneratedItem], allowed_kinds: set[str]) -> tuple[list[AssignmentItem], list[str]]:
    """Validate generated items; return (items ordered by difficulty, reasons for any dropped)."""
    items, dropped = [], []
    for n, g in enumerate(generated, start=1):
        if g.kind not in allowed_kinds:
            dropped.append(f"item {n}: kind {g.kind!r} not allowed here")
            continue
        try:
            items.append(
                AssignmentItem(
                    id=f"q{n}",
                    kind=g.kind,  # type: ignore[arg-type]
                    prompt=g.prompt.strip(),
                    difficulty=min(max(g.difficulty, 1), 3),
                    rubric=g.rubric.strip(),
                    template=g.template,
                    blanks=[Blank(id=f"q{n}b{i + 1}", answer=b.answer.strip(), accept=b.accept) for i, b in enumerate(g.blanks)],
                    code=g.code,
                )
            )
        except ValidationError as exc:
            dropped.append(f"item {n}: {exc.errors()[0]['msg']}")
    items.sort(key=lambda i: (i.kind == "teach_back", i.difficulty))  # stable: escalating; teach-back last
    return items[:MAX_ITEMS], dropped


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def chapter_text(slides: Sequence[Slide], chapter: SyllabusNode) -> str:
    first, last = chapter.slide_range
    text = "\n\n".join(f"[Slide {s.index + 1}] {s.text.strip()}" for s in slides if first <= s.index <= last)
    return text[:MAX_CHAPTER_CHARS]


async def generate_checkpoint(
    router: ModelRouter, project: ProjectState, chapter: SyllabusNode, slides: Sequence[Slide]
) -> Assignment:
    misconceptions = [f"{m.concept}: {m.description}" for m in project.open_misconceptions if m.chapter_id == chapter.chapter_id]
    previous = [i.prompt for a in project.assignments if a.chapter_id == chapter.chapter_id for i in a.items]
    prompt = prompts.checkpoint_prompt(chapter.title, chapter.depth, chapter_text(slides, chapter), misconceptions, previous)
    items = await _generate_items(router, prompt, {"short_answer", "fill_blank", "whiteboard"})
    kinds = {i.kind for i in items}
    if "short_answer" not in kinds or "fill_blank" not in kinds:
        raise AssignmentGenerationError(f"checkpoint needs a short_answer and a fill_blank; got {sorted(kinds)}")
    return Assignment(
        assignment_id=f"chk_{uuid.uuid4().hex[:8]}",
        kind="checkpoint",
        chapter_id=chapter.chapter_id,
        title=f"Checkpoint: {chapter.title}",
        items=items,
        created_at=_now(),
    )


async def generate_exam(router: ModelRouter, project: ProjectState) -> Assignment:
    chapters = "\n".join(f"- {c.title}: {c.summary} (key terms: {', '.join(c.key_concepts)})" for c in project.syllabus)
    misconceptions = [f"{m.concept}: {m.description}" for m in project.open_misconceptions][:MAX_EXAM_MISCONCEPTIONS]
    prompt = prompts.exam_prompt(project.title or project.project_id, chapters, misconceptions, project.target_depth or "intuition")
    items = await _generate_items(router, prompt, {"short_answer", "fill_blank", "teach_back"})
    if sum(i.kind == "teach_back" for i in items) != 1:
        raise AssignmentGenerationError("final exam needs exactly one teach_back item")
    return Assignment(
        assignment_id=f"exam_{uuid.uuid4().hex[:8]}",
        kind="final_exam",
        title=f"Final exam: {project.title or project.project_id}",
        items=items,
        created_at=_now(),
    )


async def _generate_items(router: ModelRouter, prompt: str, allowed: set[str]) -> list[AssignmentItem]:
    try:
        generated = await generate_json(
            router, "deep_grader", [TextPart(text=prompt)], SCHEMA, GeneratedAssignment,
            system=prompts.CURRICULUM_SYSTEM, purpose="curriculum.assignment",
        )
    except StructuredOutputError as exc:
        raise AssignmentGenerationError(str(exc)) from exc
    items, dropped = build_items(generated.items, allowed)
    if len(items) < MIN_ITEMS:
        raise AssignmentGenerationError(f"only {len(items)} usable items ({'; '.join(dropped) or 'none dropped'})")
    return items


def latest(project: ProjectState, chapter_id: Optional[str], kind: str) -> Optional[Assignment]:
    matches = [a for a in project.assignments if a.chapter_id == chapter_id and a.kind == kind]
    return matches[-1] if matches else None
