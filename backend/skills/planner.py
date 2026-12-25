"""The model calls behind a tree: planning it, writing its placement questions, and testing one skill."""

from __future__ import annotations

import logging
import random
import uuid
from typing import Optional, Sequence

from pydantic import BaseModel, Field, ValidationError

from backend.curriculum import assignments as gen
from backend.curriculum.models import Assignment, AssignmentItem
from backend.curriculum.prompts import QUICK_CHECK_KINDS
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.skills.tree import MAX_SKILLS, PlannedSkill, Skill, SkillTree, sound

log = logging.getLogger(__name__)

PLAN_ROLE = "deep_grader"
PROBE_ROLE = "scribe_fast"
TEST_ITEMS = 3
MAX_LECTURE_CHARS = 6000
_rng = random.Random()

SYSTEM = (
    "You have taught this subject one-on-one for years and know in which order it comes together, what people skip, and what they "
    "regret skipping. You are concrete and exact. Return only the JSON requested."
)
_SKILL = {
    "type": "object",
    "properties": {
        "key": {"type": "string"},
        "name": {"type": "string"},
        "gist": {"type": "string"},
        "concepts": {"type": "array", "items": {"type": "string"}},
        "needs": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["key", "name", "gist", "concepts", "needs"],
}
TREE_SCHEMA = {
    "type": "object",
    "properties": {"title": {"type": "string"}, "skills": {"type": "array", "items": _SKILL}},
    "required": ["title", "skills"],
}
PROBE_SCHEMA = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "skill": {"type": "string"},
                    "question": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "correct": {"type": "integer"},
                    "why": {"type": "string"},
                },
                "required": ["skill", "question", "options", "correct", "why"],
            },
        }
    },
    "required": ["questions"],
}


class PlannedTree(BaseModel):
    title: str = ""
    skills: list[PlannedSkill] = Field(default_factory=list)


class _Probe(BaseModel):
    skill: str
    question: str
    options: list[str]
    correct: int
    why: str = ""


class _Probes(BaseModel):
    questions: list[_Probe] = Field(default_factory=list)


def tree_prompt(goal: str, record: str = "", current: Sequence[Skill] = (), change: str = "") -> str:
    lines = [
        f'A student wants to get here: "{goal}"',
        "Plan the skill tree that leads there: every skill on the way, and which ones have to come first.",
        f"- 9 to 15 skills for a field or a craft, 5 to 8 for a single question; never more than {MAX_SKILLS}. Leave out whatever the goal "
        "doesn't need, however classic it is.",
        "- A skill is one thing a person can do or explain after a lesson of about 15 minutes. `name`: 1 to 4 words, as in the index of "
        "a textbook. `gist`: what they can then do, at most 12 words, starting with a verb. `concepts`: the 2 to 4 technical terms it "
        "covers. `key`: a short handle of your own.",
        "- `needs`: the keys of the skills a student cannot do without in that lesson, at most 3, only the ones right under it. If the "
        "lesson could be followed without it, it isn't a need.",
        "- Start where someone with this goal really starts: 2 to 4 first skills that need nothing, above what everyone who asks for this "
        "already has.",
        "- Keep things that don't depend on each other on separate branches, so the student has a choice at every point. No single long "
        "chain, and at most 6 steps from the ground to the top.",
        "- The last skill is the goal itself, as something they can do. It brings the branches together.",
        "`title`: the goal in 2 to 5 words.",
    ]
    if record:
        lines.append(f"What this student has shown in other topics (use the same names where a skill is the same thing): {record}")
    if current:
        lines += ["", "THE TREE THEY HAVE NOW:", *(f"- {s.id}: {s.name}. {s.gist} (needs: {', '.join(s.needs) or 'nothing'})" for s in current), "",
                  f'They ask for this change: "{change}"', "Change what that asks for and leave the rest as it is, with the same keys and names."]
    return "\n".join(lines)


async def plan_tree(router: ModelRouter, goal: str, record: str = "", current: Sequence[Skill] = (), change: str = "") -> tuple[str, list[Skill]]:
    planned = await generate_json(router, PLAN_ROLE, [TextPart(text=tree_prompt(goal, record, current, change))], TREE_SCHEMA, PlannedTree,
                                  system=SYSTEM, purpose="skills.plan")
    return " ".join(planned.title.split())[:60].rstrip(".") or goal[:60], sound(planned.skills)


def probe_prompt(goal: str, skills: Sequence[Skill]) -> str:
    return "\n".join([
        f'A student is about to learn towards "{goal}". Before anything is taught, find out what they can already do.',
        "Write one multiple-choice question for each skill below, so that someone who has the skill gets it right within 30 seconds, and "
        "someone who has only heard the words does not.",
        "- Ask them to use it: predict what happens, spot what is wrong, pick the right move in a small concrete case. Never ask what a "
        "term means. At most 35 words.",
        "- 3 options of at most 12 words, exactly one right (`correct`: its 0-based index). Each wrong one is what a sensible person without "
        "the skill would say. Don't make the right one longer or more careful than the others.",
        "- Compute every number you use and check it. `why`: the reason the right one is right, in at most 18 words.",
        "`skill` is the key before the colon. Write one for every skill.",
        "",
        *(f"{s.id}: {s.name}. {s.gist}" for s in skills),
    ])


async def write_probes(router: ModelRouter, goal: str, skills: Sequence[Skill]) -> dict[str, AssignmentItem]:
    reply = await generate_json(router, PROBE_ROLE, [TextPart(text=probe_prompt(goal, skills))], PROBE_SCHEMA, _Probes,
                                system=SYSTEM, purpose="skills.probes")
    ids = {s.id for s in skills}
    out: dict[str, AssignmentItem] = {}
    for q in reply.questions:
        if q.skill not in ids or q.skill in out:
            continue
        try:
            item = AssignmentItem(id="p", kind="mcq", prompt=q.question.strip(), options=q.options, correct=q.correct,
                                  explanations=[q.why.strip() if i == q.correct else "" for i in range(len(q.options))])
        except ValidationError as exc:
            log.info("dropped a placement question for %s: %s", q.skill, exc.errors()[0]["msg"])
            continue
        out[q.skill] = gen.shuffle_options(item, _rng)
    return out


def test_prompt(tree: SkillTree, skill: Skill, rests_on: Sequence[Skill], lecture: str, previous: Sequence[str]) -> str:
    lines = [
        f'Write exactly {TEST_ITEMS} questions that settle whether a student has this skill: "{skill.name}": {skill.gist}',
        f"It covers {', '.join(skill.concepts) or skill.name}. It is one step towards \"{tree.goal}\"."
        + (f" They can be expected to have: {', '.join(s.name for s in rests_on)}." if rests_on else ""),
        "Someone who has it passes easily. Someone who has only read about it does not. Each question puts them in a new situation with its own "
        "numbers or facts and asks them to use the skill: predict, choose, compute, find the fault. At most 40 words each; options at most 12.",
        "Two `mcq` (difficulty 1 and 2), then one `short_answer` (difficulty 2) that two sentences can answer and that asks for the reason.",
        QUICK_CHECK_KINDS["mcq"].replace("- One `mcq`", "- Each `mcq`"),
        QUICK_CHECK_KINDS["short_answer"].replace("- One `short_answer` that", "- The `short_answer` is one"),
        f"- concept: which of these it tests: {', '.join(skill.concepts) or skill.name}.",
        "Compute every number you use and check it.",
    ]
    if previous:
        lines.append("They have seen these already, so ask something else:\n- " + "\n- ".join(previous[-9:]))
    if lecture:
        lines.append(f"\nThe lecture they had on it (don't reuse its examples):\n{lecture[:MAX_LECTURE_CHARS]}")
    return "\n".join(lines)


async def write_test(router: ModelRouter, tree: SkillTree, skill: Skill, lecture: str = "") -> Assignment:
    rests_on = [s for s in tree.skills if s.id in skill.needs]
    previous = [i.prompt for t in skill.tests for i in t.items] + ([skill.probe.prompt] if skill.probe else [])
    items = await gen.generate_items(router, test_prompt(tree, skill, rests_on, lecture, previous), {"mcq", "short_answer"}, max_items=TEST_ITEMS,
                                      min_items=TEST_ITEMS - 1, schema=gen.RECAP_SCHEMA, role=gen.QUICK_CHECK_ROLE)
    return Assignment(assignment_id=f"skl_{uuid.uuid4().hex[:8]}", kind="skill_test", title=skill.name, items=items, created_at=gen.now())


def lecture_request(tree: SkillTree, skill: Skill, missed: Optional[str] = None) -> tuple[str, str]:
    """What to build for a skill: the topic, and what is known of the student. The rest of the tree is where it must not go."""
    beneath = {s.id: s for s in tree.skills if s.id in skill.needs}
    later = [s.name for s in tree.skills if skill.id in s.needs]
    topic = [f"{skill.name}: {skill.gist}".rstrip(".: ") + ".", f"Cover {', '.join(skill.concepts)}." if skill.concepts else "",
             f'It is one step on the way to "{tree.goal}", so take examples from there.',
             f"These come later and have lectures of their own, so don't teach them: {', '.join(later)}." if later else ""]
    student = f"They have already covered {', '.join(s.name for s in beneath.values())}." if beneath else ""
    return " ".join(t for t in topic if t), " ".join(t for t in (student, missed or "") if t)
