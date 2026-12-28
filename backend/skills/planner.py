"""The model calls behind a tree: planning it, adding to it, writing its placement questions, testing one skill, and mixed
practice across several."""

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
from backend.knowledge.names import same_concept
from backend.skills.tree import MAX_SKILLS, PlannedSkill, Round, Skill, SkillTree, UnusableTree, graft, sound

log = logging.getLogger(__name__)

PLAN_ROLE = "deep_grader"
PROBE_ROLE = "scribe_fast"
TEST_ITEMS = 3
PRACTICE_ITEMS = 5
MIN_PRACTICE_ITEMS = 2
IDEAS_AHEAD = 3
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
PLACED_SCHEMA = {
    "type": "object",
    "properties": {"skill": _SKILL, "before": {"type": "array", "items": {"type": "string"}}},
    "required": ["skill", "before"],
}
AHEAD_SCHEMA = {
    "type": "object",
    "properties": {
        "goals": {
            "type": "array",
            "items": {"type": "object", "properties": {"goal": {"type": "string"}, "why": {"type": "string"}}, "required": ["goal", "why"]},
        }
    },
    "required": ["goals"],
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


class _Placed(BaseModel):
    skill: PlannedSkill
    before: list[str] = Field(default_factory=list)


class Ahead(BaseModel):
    """Somewhere to go on to."""

    goal: str
    why: str = ""


class _Aheads(BaseModel):
    goals: list[Ahead] = Field(default_factory=list)


class _Probe(BaseModel):
    skill: str
    question: str
    options: list[str]
    correct: int
    why: str = ""


class _Probes(BaseModel):
    questions: list[_Probe] = Field(default_factory=list)


_HOW_A_SKILL_IS_WRITTEN = (
    "`name`: 1 to 4 words, as in the index of a textbook. `gist`: what they can then do, at most 12 words, starting with a verb. "
    "`concepts`: the 2 to 4 technical terms it covers, written as in that index too. `key`: a short handle of your own."
)


def _listed(skills: Sequence[Skill]) -> list[str]:
    return [f"- {s.id}: {s.name}. {s.gist} (covers: {', '.join(s.concepts) or s.name}; needs: {', '.join(s.needs) or 'nothing'})" for s in skills]


def tree_prompt(goal: str, record: str = "", current: Sequence[Skill] = (), change: str = "") -> str:
    lines = [
        f'A student wants to get here: "{goal}"',
        "Plan the skill tree that leads there: every skill on the way, and which ones have to come first.",
        f"- 9 to 15 skills for a field or a craft, 5 to 8 for a single question; never more than {MAX_SKILLS}. Leave out whatever the goal "
        "doesn't need, however classic it is.",
        f"- A skill is one thing a person can do or explain after a lesson of about 15 minutes. {_HOW_A_SKILL_IS_WRITTEN}",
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
        lines += ["", "THE TREE THEY HAVE NOW:", *_listed(current), "",
                  f'They ask for this change: "{change}"', "Change what that asks for and leave the rest as it is, with the same keys, names and concepts."]
    return "\n".join(lines)


async def plan_tree(router: ModelRouter, goal: str, record: str = "", current: Sequence[Skill] = (), change: str = "") -> tuple[str, list[Skill]]:
    planned = await generate_json(router, PLAN_ROLE, [TextPart(text=tree_prompt(goal, record, current, change))], TREE_SCHEMA, PlannedTree,
                                  system=SYSTEM, purpose="skills.plan")
    return " ".join(planned.title.split())[:60].rstrip(".") or goal[:60], sound(planned.skills)


async def place_skill(router: ModelRouter, tree: SkillTree, wanted: str) -> tuple[list[Skill], str]:
    """The tree with one more skill in it, where it belongs, and that skill's id."""
    prompt = "\n".join([
        f'A student works towards "{tree.goal}" with this skill tree:', *_listed(tree.skills), "",
        f'They want to add: "{wanted}". Write it as one skill of this tree and say where it belongs.',
        f"- {_HOW_A_SKILL_IS_WRITTEN}",
        "- `needs`: the keys of the skills above that a lesson on it can't do without, at most 3, only the ones right under it. Empty if it "
        "can be learned from nothing.",
        "- `before`: the keys of skills above that can't be learned without it. Mostly empty: only what truly rests on it.",
    ])
    placed = await generate_json(router, PLAN_ROLE, [TextPart(text=prompt)], PLACED_SCHEMA, _Placed, system=SYSTEM, purpose="skills.place")
    skills = graft(tree, [placed.skill], placed.before)
    return skills, next(s.id for s in skills if same_concept(s.name, placed.skill.name))


async def look_ahead(router: ModelRouter, tree: SkillTree) -> list[Ahead]:
    prompt = "\n".join([
        f'A student set out for "{tree.goal}" and learned this on the way: {", ".join(s.name for s in tree.skills)}.',
        f"What could they go on to? Give {IDEAS_AHEAD} goals that build on it, in different directions: one that goes deeper, one that puts it to "
        "use on something real, one that carries it into a neighbouring field.",
        "`goal`: something they will then be able to do, at most 9 words, starting with a verb. `why`: what of theirs it builds on, at most 12 words.",
    ])
    said = await generate_json(router, PROBE_ROLE, [TextPart(text=prompt)], AHEAD_SCHEMA, _Aheads, system=SYSTEM, purpose="skills.ahead")
    return [a for a in said.goals if a.goal.strip()][:IDEAS_AHEAD]


async def grow_on(router: ModelRouter, tree: SkillTree, goal: str) -> tuple[str, list[Skill]]:
    """The tree carried on to a goal beyond the one it had, which becomes a skill on the way."""
    prompt = "\n".join([
        f'A student has this skill tree, which leads to "{tree.goal}":', *_listed(tree.skills), "",
        f'Now they want to go on, to: "{goal}"',
        "Plan the 3 to 7 skills that lead there from what the tree already has. Return only the new ones; the last is the new goal itself.",
        f"- A skill is one thing a person can do or explain after a lesson of about 15 minutes. {_HOW_A_SKILL_IS_WRITTEN}",
        "- `needs`: the keys of skills above or new ones, at most 3, only the ones right under it.",
        "`title`: the new goal in 2 to 5 words.",
    ])
    planned = await generate_json(router, PLAN_ROLE, [TextPart(text=prompt)], TREE_SCHEMA, PlannedTree, system=SYSTEM, purpose="skills.extend")
    new = [p for p in planned.skills if not any(same_concept(p.name, s.name) for s in tree.skills)]
    if not new:
        raise UnusableTree("nothing new was planned")
    new[-1].needs = [tree.skills[-1].id, *new[-1].needs]  # the way there leads through the goal they had
    return " ".join(planned.title.split())[:60].rstrip(".") or goal[:60], graft(tree, new)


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


def practice_prompt(tree: SkillTree, picks: Sequence[Skill], previous: Sequence[str]) -> str:
    lines = [
        f'A student on the way to "{tree.goal}" practises what they have learned, mixed on purpose, so that they have to work out what each '
        f"question is about. Write exactly {len(picks)} questions, one for each line:",
        *(f"{n}. {s.id}: {s.name}. {s.gist} (covers: {', '.join(s.concepts) or s.name})" for n, s in enumerate(picks, 1)),
        "Someone who had the skill a month ago gets it right after a moment's thought. Each question puts them in a new situation with its own "
        "numbers or facts and asks them to use the skill: predict, choose, compute, find the fault. Don't name the skill or hint at which one is "
        "meant. At most 40 words each; options at most 12.",
        f"The first {len(picks) - 1} are `mcq`, the last is a `short_answer` that two sentences can answer and that asks for the reason.",
        QUICK_CHECK_KINDS["mcq"].replace("- One `mcq`", "- Each `mcq`"),
        QUICK_CHECK_KINDS["short_answer"].replace("- One `short_answer` that", "- The `short_answer` is one"),
        "- concept: the key of its line, exactly as written before the colon.",
        "Compute every number you use and check it.",
    ]
    if previous:
        lines.append("They have seen these already, so ask something else:\n- " + "\n- ".join(previous))
    return "\n".join(lines)


async def write_practice(router: ModelRouter, tree: SkillTree, picks: Sequence[Skill]) -> Round:
    previous = [i.prompt for r in tree.rounds[-2:] for i in r.practice.items]
    items = await gen.generate_items(router, practice_prompt(tree, picks, previous), {"mcq", "short_answer"}, max_items=len(picks) + 3,  # some may be about nothing on the list
                                     min_items=1, schema=gen.RECAP_SCHEMA, role=gen.QUICK_CHECK_ROLE)
    about: dict[str, str] = {}
    for item in items:
        skill = next((s for s in picks if item.concept.strip().lower() == s.id), None) or next(
            (s for s in picks if any(same_concept(item.concept, name) for name in (s.name, *s.concepts))), None)
        if skill is not None:
            about[item.id], item.concept = skill.id, skill.name
    items = [i for i in items if i.id in about][: len(picks)]
    if len(items) < min(MIN_PRACTICE_ITEMS, len(picks)):
        raise gen.AssignmentGenerationError(f"only {len(items)} usable questions")
    return Round(practice=Assignment(assignment_id=f"prc_{uuid.uuid4().hex[:8]}", kind="practice", title="Practice", items=items, created_at=gen.now()),
                 skills={i.id: about[i.id] for i in items})


def lecture_request(tree: SkillTree, skill: Skill, missed: Optional[str] = None) -> tuple[str, str]:
    """What to build for a skill: the topic, and what is known of the student. The rest of the tree is where it must not go."""
    beneath = {s.id: s for s in tree.skills if s.id in skill.needs}
    later = [s.name for s in tree.skills if skill.id in s.needs]
    topic = [f"{skill.name}: {skill.gist}".rstrip(".: ") + ".", f"Cover {', '.join(skill.concepts)}." if skill.concepts else "",
             f'It is one step on the way to "{tree.goal}", so take examples from there.',
             f"These come later and have lectures of their own, so don't teach them: {', '.join(later)}." if later else ""]
    student = f"They have already covered {', '.join(s.name for s in beneath.values())}." if beneath else ""
    return " ".join(t for t in topic if t), " ".join(t for t in (student, missed or "") if t)
