"""Grade one submitted assignment, item by item.

  fill_blank    exact rules, instant and free: normalised text, numbers compared as numbers
  mcq           exact rule; a wrong option logs the misconception it was written to catch
  short_answer  deep_grader against the item's rubric
  whiteboard    qa_vision on the sketch PNG against the rubric
  teach_back    deep_grader on the spoken transcript + whiteboard PNG

Model graders return a score and feedback; the verdict comes from the score
via fixed thresholds here, so "correct" means the same thing everywhere.
Empty answers are marked incorrect without a model call. All items are graded
concurrently.
"""

from __future__ import annotations

import asyncio
import math
import re
from dataclasses import dataclass
from typing import Optional

from pydantic import BaseModel

from backend.curriculum import prompts
from backend.curriculum.models import Answer, Assignment, AssignmentItem, ItemGrade, Verdict
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, TextPart
from backend.llm.structured import generate_json

CORRECT_AT = 0.8  # score >= this is "correct"
PARTIAL_AT = 0.4  # score >= this is "partial"

GRADE_SCHEMA = {
    "type": "object",
    "properties": {
        "score": {"type": "number", "minimum": 0, "maximum": 1},
        "feedback": {"type": "string"},
        "misconception_concept": {"type": "string"},
        "misconception_description": {"type": "string"},
    },
    "required": ["score", "feedback"],
}


class ModelGrade(BaseModel):
    score: float
    feedback: str
    misconception_concept: str = ""
    misconception_description: str = ""


@dataclass
class GradedItem:
    grade: ItemGrade
    misconception: Optional[tuple[str, str]] = None  # (concept, description) to log


def verdict_for(score: float) -> Verdict:
    if score >= CORRECT_AT:
        return "correct"
    return "partial" if score >= PARTIAL_AT else "incorrect"


# fill-in-the-blank


def _normalise(text: str, code: bool) -> str:
    text = text.strip()
    if code:
        return re.sub(r"\s+", "", text)  # code: whitespace never matters
    text = re.sub(r"\s+", " ", text.lower())
    return text.strip(" .,;:!?\"'`")


def _as_number(text: str) -> Optional[float]:
    try:
        return float(text.replace(",", "").replace("_", ""))
    except ValueError:
        return None


def blank_matches(given: str, expected: list[str], code: bool) -> bool:
    g = _normalise(given, code)
    if not g:
        return False
    for option in expected:
        e = _normalise(option, code)
        if g == e:
            return True
        gn, en = _as_number(g), _as_number(e)
        if gn is not None and en is not None and math.isclose(gn, en, rel_tol=1e-6, abs_tol=1e-9):
            return True
    return False


def grade_fill_blank(item: AssignmentItem, answer: Answer) -> GradedItem:
    wrong = [b for b in item.blanks if not blank_matches(answer.blanks.get(b.id, ""), [b.answer, *b.accept], item.code)]
    score = (len(item.blanks) - len(wrong)) / len(item.blanks)
    if not wrong:
        feedback = "All blanks correct."
    else:
        fixes = "; ".join(f"blank {item.blanks.index(b) + 1}: expected \"{b.answer}\"" for b in wrong)
        feedback = f"{len(wrong)} of {len(item.blanks)} blanks wrong ({fixes})."
    return GradedItem(ItemGrade(item_id=item.id, score=score, verdict=verdict_for(score), feedback=feedback))


# multiple choice


def _letter(index: int) -> str:
    return chr(ord("A") + index)


def grade_mcq(item: AssignmentItem, answer: Answer) -> GradedItem:
    assert item.correct is not None  # guaranteed by AssignmentItem's validator
    right = f"{_letter(item.correct)}: {item.explanations[item.correct]}".rstrip(": ")
    choice = answer.choice
    if choice is None or not 0 <= choice < len(item.options):
        return GradedItem(ItemGrade(item_id=item.id, score=0.0, verdict="incorrect",
                                    feedback=f"No option was chosen. The answer is {right}"))
    if choice == item.correct:
        return GradedItem(ItemGrade(item_id=item.id, score=1.0, verdict="correct", feedback=f"Correct. {right}".strip()))
    why_wrong = item.explanations[choice]
    feedback = f"You chose {_letter(choice)}{': ' + why_wrong if why_wrong else '.'} The answer is {right}"
    belief = item.option_misconceptions[choice].strip()
    misconception = (item.concept or item.prompt[:60], belief) if belief else None
    return GradedItem(ItemGrade(item_id=item.id, score=0.0, verdict="incorrect", feedback=feedback), misconception)


# model-graded kinds


def _empty(item: AssignmentItem, what: str) -> GradedItem:
    return GradedItem(ItemGrade(item_id=item.id, score=0.0, verdict="incorrect", feedback=f"No {what} was submitted."))


def _from_model(item: AssignmentItem, result: ModelGrade) -> GradedItem:
    score = min(max(result.score, 0.0), 1.0)
    misconception = None
    if result.misconception_concept.strip() and result.misconception_description.strip() and score < CORRECT_AT:
        misconception = (result.misconception_concept, result.misconception_description)
    return GradedItem(ItemGrade(item_id=item.id, score=score, verdict=verdict_for(score), feedback=result.feedback.strip()), misconception)


async def grade_item(
    router: ModelRouter, item: AssignmentItem, answer: Answer, image: Optional[bytes], depth: str
) -> GradedItem:
    if item.kind == "fill_blank":
        return grade_fill_blank(item, answer)
    if item.kind == "mcq":
        return grade_mcq(item, answer)
    if item.kind == "short_answer":
        if not answer.text.strip():
            return _empty(item, "answer")
        parts = [TextPart(text=prompts.grade_text_prompt(item.prompt, item.rubric, answer.text, depth))]
        role = "deep_grader"
    elif item.kind == "whiteboard":
        if not image:
            return _empty(item, "sketch")
        parts = [TextPart(text=prompts.grade_sketch_prompt(item.prompt, item.rubric, depth)), ImagePart(data=image, label="student sketch")]
        role = "qa_vision"
    else:  # teach_back
        if not image and not answer.transcript.strip():
            return _empty(item, "explanation or sketch")
        parts = [TextPart(text=prompts.grade_teach_back_prompt(item.prompt, item.rubric, answer.transcript, depth))]
        if image:
            parts.append(ImagePart(data=image, label="student whiteboard"))
        role = "deep_grader"
    result = await generate_json(
        router, role, parts, GRADE_SCHEMA, ModelGrade,  # type: ignore[arg-type]
        system=prompts.CURRICULUM_SYSTEM, purpose=f"grading.{item.kind}",
    )
    return _from_model(item, result)


async def grade_assignment(
    router: ModelRouter, assignment: Assignment, answers: dict[str, Answer], images: dict[str, bytes], depth: str
) -> list[GradedItem]:
    return list(
        await asyncio.gather(
            *(grade_item(router, item, answers.get(item.id, Answer()), images.get(item.id), depth) for item in assignment.items)
        )
    )
