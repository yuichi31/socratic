"""Generate chapter checkpoints, recap quizzes, one-question quick checks and the final exam.

The model fills a flat item schema; ``build_items`` turns that into validated
AssignmentItems, drops malformed ones, orders them by difficulty, and checks
the mix the spec asks for. Structural rules live here, not in the prompt.
"""

from __future__ import annotations

import copy
import random
import uuid
from datetime import datetime, timezone
from typing import Literal, Optional, Sequence

from pydantic import BaseModel, Field, ValidationError

from backend.config import Role
from backend.curriculum import prompts
from backend.curriculum.models import Assignment, AssignmentItem, Blank
from backend.ingestion.slides import Slide
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import StructuredOutputError, generate_json
from backend.state.models import ProjectState, SyllabusNode

MIN_ITEMS = 3
MAX_ITEMS = 6
MIN_RECAP_ITEMS, MAX_RECAP_ITEMS = 5, 10
MAX_EXAM_MISCONCEPTIONS = 3
MAX_CHAPTER_CHARS = 8000
_rng = random.Random()
QUICK_CHECK_ROLE: Role = "teacher_fast"  # the student is waiting for this one: speed over depth

QuickCheckKind = Literal["mcq", "short_answer"]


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
    concept: str = ""
    options: list[str] = Field(default_factory=list)
    correct: int = -1
    explanations: list[str] = Field(default_factory=list)
    option_misconceptions: list[str] = Field(default_factory=list)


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
                    "kind": {"type": "string", "enum": ["short_answer", "fill_blank", "whiteboard", "teach_back", "mcq"]},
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
                    "concept": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "correct": {"type": "integer"},
                    "explanations": {"type": "array", "items": {"type": "string"}},
                    "option_misconceptions": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["kind", "prompt", "difficulty", "rubric"],
            },
        },
    },
    "required": ["title", "items"],
}

# Recaps mix kinds whose fields differ; every field is required (empty where it doesn't apply), because a
# live run left the rubric out of open-ended items when only kind/prompt/difficulty were required.
RECAP_SCHEMA = copy.deepcopy(SCHEMA)
RECAP_SCHEMA["properties"]["items"]["items"]["properties"]["kind"]["enum"] = ["mcq", "short_answer"]
RECAP_SCHEMA["properties"]["items"]["items"]["required"] = [
    "kind", "prompt", "difficulty", "concept", "rubric", "options", "correct", "explanations", "option_misconceptions",
]


class AssignmentGenerationError(RuntimeError):
    pass


def build_items(
    generated: Sequence[GeneratedItem], allowed_kinds: set[str], max_items: int = MAX_ITEMS
) -> tuple[list[AssignmentItem], list[str]]:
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
                    concept=g.concept.strip(),
                    options=g.options,
                    correct=g.correct if g.kind == "mcq" else None,
                    explanations=[e.strip() for e in g.explanations],
                    option_misconceptions=[m.strip() for m in g.option_misconceptions],
                )
            )
        except ValidationError as exc:
            dropped.append(f"item {n}: {exc.errors()[0]['msg']}")
    items.sort(key=lambda i: (i.kind == "teach_back", i.difficulty))  # stable: escalating; teach-back last
    return items[:max_items], dropped


def shuffle_options(item: AssignmentItem, rng: random.Random) -> AssignmentItem:
    """The same question with its options in random order. Models put the right one first far too often, and
    asking them to vary it doesn't help (seen live: 4 of 5)."""
    if item.kind != "mcq" or item.correct is None:
        return item
    order = list(range(len(item.options)))
    rng.shuffle(order)
    return item.model_copy(update={
        "options": [item.options[i] for i in order],
        "explanations": [item.explanations[i] for i in order],
        "option_misconceptions": [item.option_misconceptions[i] for i in order],
        "correct": order.index(item.correct),
    })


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


def recap_size(first: int, last: int) -> int:
    """5 questions for a short span, up to 10 for a long one."""
    return min(MAX_RECAP_ITEMS, max(MIN_RECAP_ITEMS, last - first + 3))


def recap_text(slides: Sequence[Slide], first: int, last: int) -> str:
    """Slide text plus the professor's teaching notes (generated decks), for the recap writer."""
    blocks = []
    for s in slides:
        if first <= s.index <= last:
            block = f"[Slide {s.index + 1}] {s.text.strip()}"
            if s.teaching_notes.strip():
                block += f"\n(Professor's notes: {s.teaching_notes.strip()})"
            blocks.append(block)
    return "\n\n".join(blocks)[:MAX_CHAPTER_CHARS]


async def generate_recap(
    router: ModelRouter, project: ProjectState, chapter: SyllabusNode, slides: Sequence[Slide], first: int, last: int
) -> Assignment:
    """A recap quiz on slides ``first..last``: the same ideas in new situations, MCQ and open-ended."""
    n = recap_size(first, last)
    misconceptions = [f"{m.concept}: {m.description}" for m in project.open_misconceptions if m.chapter_id == chapter.chapter_id]
    previous = [i.prompt for a in project.assignments if a.chapter_id == chapter.chapter_id for i in a.items]
    prompt = prompts.recap_prompt(
        chapter.title, chapter.depth, first, last, n, chapter.key_concepts, recap_text(slides, first, last),
        misconceptions, previous,
    )
    items = await _generate_items(router, prompt, {"mcq", "short_answer"}, max_items=MAX_RECAP_ITEMS,
                                  min_items=MIN_RECAP_ITEMS, schema=RECAP_SCHEMA)
    kinds = [i.kind for i in items]
    if "mcq" not in kinds or "short_answer" not in kinds:
        raise AssignmentGenerationError(f"a recap needs both mcq and open-ended questions; got {sorted(set(kinds))}")
    span = f"slide {first + 1}" if first == last else f"slides {first + 1}-{last + 1}"
    return Assignment(
        assignment_id=f"rcp_{uuid.uuid4().hex[:8]}",
        kind="recap",
        chapter_id=chapter.chapter_id,
        slide_range=(first, last),
        title=f"Recap: {chapter.title} ({span})",
        items=items,
        created_at=_now(),
    )


async def generate_quick_check(
    router: ModelRouter, project: ProjectState, chapter: Optional[SyllabusNode], slides: Sequence[Slide],
    first: int, last: int, kind: QuickCheckKind = "mcq",
) -> Assignment:
    """One question on slides ``first..last``, for a card in the conversation. Works without an outline too."""
    chapter_id = chapter.chapter_id if chapter else None
    title = chapter.title if chapter else project.title or project.project_id
    misconceptions = [f"{m.concept}: {m.description}" for m in project.open_misconceptions if m.chapter_id == chapter_id]
    previous = [i.prompt for a in project.assignments if a.chapter_id == chapter_id for i in a.items]
    prompt = prompts.quick_check_prompt(
        title, chapter.depth if chapter else project.target_depth or "intuition", first, last, kind,
        chapter.key_concepts if chapter else [], recap_text(slides, first, last), misconceptions, previous,
    )
    items = await _generate_items(router, prompt, {kind}, max_items=1, min_items=1, schema=RECAP_SCHEMA,
                                  role=QUICK_CHECK_ROLE)
    return Assignment(
        assignment_id=f"qck_{uuid.uuid4().hex[:8]}",
        kind="quick_check",
        chapter_id=chapter_id,
        slide_range=(first, last),
        title="Quick check",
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


async def _generate_items(
    router: ModelRouter, prompt: str, allowed: set[str], max_items: int = MAX_ITEMS, min_items: int = MIN_ITEMS,
    schema: dict = SCHEMA, role: Role = "deep_grader",
) -> list[AssignmentItem]:
    try:
        generated = await generate_json(
            router, role, [TextPart(text=prompt)], schema, GeneratedAssignment,
            system=prompts.CURRICULUM_SYSTEM, purpose="curriculum.assignment",
        )
    except StructuredOutputError as exc:
        raise AssignmentGenerationError(str(exc)) from exc
    items, dropped = build_items(generated.items, allowed, max_items)
    items = [shuffle_options(item, _rng) for item in items]
    if len(items) < min_items:
        raise AssignmentGenerationError(f"only {len(items)} usable items ({'; '.join(dropped) or 'none dropped'})")
    return items


def latest(project: ProjectState, chapter_id: Optional[str], kind: str) -> Optional[Assignment]:
    matches = [a for a in project.assignments if a.chapter_id == chapter_id and a.kind == kind]
    return matches[-1] if matches else None
