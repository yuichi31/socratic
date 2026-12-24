"""The conversation before a lecture is built: find out what the student already knows, then set the level.

Two or three short questions, asked one at a time. They are diagnostic questions about the topic itself
("what do you expect happens to X if Y?"), because what someone can predict says more than how they rate
themselves. The result is a short description of the student, which the lecture planner reads
(``plan_prompts.request_with_student``) and the tutor keeps as ``ProjectState.baseline``.

Stateless: the browser sends the questions and answers so far with every call, so an abandoned
conversation leaves nothing behind. The API is ``backend/api/intake.py``.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from backend.config import Role
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import Depth
from backend.authoring.plan_prompts import LectureLength

INTAKE_ROLE: Role = "teacher_fast"
MAX_QUESTIONS = 3
MAX_CHOICES = 4
MAX_ANSWER_CHARS = 1500
MAX_NOTES_CHARS = 4000

INTAKE_SYSTEM = (
    "You are a professor meeting one student for a minute before preparing a lecture for them. You are warm, "
    "direct and curious, and you never flatter. You want to know where their understanding actually stops, so the "
    "lecture starts there. Return only the JSON requested."
)

SCHEMA = {
    "type": "object",
    "properties": {
        "done": {"type": "boolean"},
        "question": {"type": "string"},
        "choices": {"type": "array", "items": {"type": "string"}},
        "student": {"type": "string"},
        "plan": {"type": "string"},
        "depth": {"type": "string", "enum": ["intuition", "implementation", "math"]},
        "length": {"type": "string", "enum": ["short", "medium", "long"]},
    },
    "required": ["done", "question", "choices", "student", "plan", "depth", "length"],
}


class IntakeTurn(BaseModel):
    question: str = Field(max_length=1000)
    answer: str = Field(max_length=MAX_ANSWER_CHARS)


class IntakeStep(BaseModel):
    """Either the next question (``done`` false), or what was learned and the settings it suggests."""

    done: bool
    question: str = ""
    choices: list[str] = Field(default_factory=list)  # short answers the student can tap instead of typing
    student: str = ""  # for the planner and the tutor: what they know, what they don't, what they want
    plan: str = ""  # said to the student: where the lecture will start and what it will build to
    depth: Depth = "intuition"
    length: LectureLength = "medium"


def intake_prompt(prompt: str, notes: str, turns: list[IntakeTurn]) -> str:
    left = MAX_QUESTIONS - len(turns)
    lines = [f"The student wants to learn: {prompt.strip() or '(see their notes)'}"]
    if notes.strip():
        lines.append(f"Their notes:\n{notes.strip()[:MAX_NOTES_CHARS]}")
    if turns:
        lines.append("So far:\n" + "\n".join(f"You: {t.question}\nStudent: {t.answer}" for t in turns))
    if left <= 0:
        lines.append("You have asked enough. Set done to true.")
    else:
        lines.append(
            f"You may ask up to {left} more question{'s' if left != 1 else ''}, one at a time. Ask only while the "
            "answer would change where the lecture starts; otherwise set done to true.\n"
            "- The first question finds out what they want this for, or what made them curious.\n"
            "- After that, ask a diagnostic question about the topic itself: a small concrete situation where they "
            "predict what happens, or say why. Never ask them to rate themselves or list what they know.\n"
            "- Build on their last answer. If it was wrong or vague, don't correct it; ask something simpler.\n"
            "- question: at most 25 words, one question only.\n"
            f"- choices: 2 to {MAX_CHOICES} short answers they might tap (at most 7 words each). For a diagnostic "
            "question include the tempting wrong answers, and always end with an honest way out such as "
            "\"No idea yet\"."
        )
    lines.append(
        "When done is true, leave question empty and choices empty, and give:\n"
        "- student: 2-4 sentences in the third person for the lecture planner: what they already have right, the "
        "specific gaps or wrong beliefs their answers showed, what they want this for. Only what they actually "
        "showed; never guess.\n"
        "- plan: one sentence of at most 25 words to the student, in the second person: what you will skip, where you will "
        "start and what they will be able to do at the end.\n"
        "- depth: intuition (ideas and analogies), implementation (how it is built and used) or math "
        "(derivations), whichever serves their goal.\n"
        "- length: short (5-10 slides), medium (10-20) or long (20-30).\n"
        "When done is false, leave student and plan empty and give your current best depth and length."
    )
    return "\n\n".join(lines)


async def next_step(router: ModelRouter, prompt: str, notes: str, turns: list[IntakeTurn]) -> IntakeStep:
    """The next question, or the result. Always finishes by MAX_QUESTIONS, whatever the model returns."""
    step = await generate_json(
        router, INTAKE_ROLE, [TextPart(text=intake_prompt(prompt, notes, turns))], SCHEMA, IntakeStep,
        system=INTAKE_SYSTEM, purpose="intake.question",
    )
    question = step.question.strip()
    if not step.done and question and len(turns) < MAX_QUESTIONS:
        choices = [c.strip() for c in step.choices if c.strip()][:MAX_CHOICES]
        return step.model_copy(update={"question": question, "choices": choices, "student": "", "plan": ""})
    student = step.student.strip() or summarize_answers(turns)
    return step.model_copy(update={"done": True, "question": "", "choices": [], "student": student})


def summarize_answers(turns: list[IntakeTurn]) -> str:
    """The student's own words, when the model finished without describing them."""
    return " ".join(f'Asked "{t.question}", the student said: "{t.answer.strip()}".' for t in turns if t.answer.strip())
