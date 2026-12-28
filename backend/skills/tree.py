"""The shape of a skill tree, and the rules that keep a planned one sound.

A model proposes skills and what each one needs. Everything here is arithmetic on that: names it once, breaks cycles,
drops needs that follow from other needs, and makes sure everything leads to the goal.
"""

from __future__ import annotations

import re
from typing import Iterable, Optional, Sequence

from pydantic import BaseModel, Field

from backend.curriculum.models import Assignment, AssignmentItem
from backend.knowledge.names import same_concept

MIN_SKILLS, MAX_SKILLS = 4, 18
MAX_GROWN = 32  # with what the student added since
MAX_NEEDS = 3
MAX_NAME_CHARS, MAX_GIST_CHARS = 48, 120
MAX_CONCEPTS = 5
RIGHT = 0.8  # of an answer in practice


class Check(BaseModel):
    """One answer about a skill in a practice round."""

    at: str  # ISO-8601 UTC
    score: float

    @property
    def right(self) -> bool:
        return self.score >= RIGHT


class Skill(BaseModel):
    id: str
    name: str
    gist: str = ""  # what you can do once you have it
    concepts: list[str] = Field(default_factory=list)  # terms it covers, as lectures name them
    needs: list[str] = Field(default_factory=list)  # ids of the skills right under it
    probe: Optional[AssignmentItem] = None  # its one placement question
    probed: Optional[bool] = None  # how that went; None: not asked
    tests: list[Assignment] = Field(default_factory=list)
    project_id: Optional[str] = None  # the lecture made for it
    checks: list[Check] = Field(default_factory=list)  # answers in practice, oldest first
    waived: bool = False  # the student says they have it


class Round(BaseModel):
    """A practice round: a few questions across several skills."""

    practice: Assignment
    skills: dict[str, str]  # question id -> skill id


class SkillTree(BaseModel):
    tree_id: str
    goal: str  # in the student's words
    title: str
    skills: list[Skill]  # what needs nothing first, the goal last
    created_at: str = ""
    touched_at: str = ""  # when anything in it last changed; set by the store
    rounds: list[Round] = Field(default_factory=list)  # the latest few

    def skill(self, skill_id: str) -> Optional[Skill]:
        return next((s for s in self.skills if s.id == skill_id), None)


class PlannedSkill(BaseModel):
    """A skill as the model proposes it."""

    key: str
    name: str
    gist: str = ""
    concepts: list[str] = Field(default_factory=list)
    needs: list[str] = Field(default_factory=list)


class UnusableTree(ValueError):
    pass


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "skill"


def under(needs: dict[str, list[str]]) -> dict[str, set[str]]:
    """Everything each skill rests on, directly or not. ``needs`` must have no cycle."""
    out: dict[str, set[str]] = {}

    def visit(i: str) -> set[str]:
        if i not in out:
            out[i] = set()
            for n in needs[i]:
                out[i] |= {n} | visit(n)
        return out[i]

    for i in needs:
        visit(i)
    return out


def levels(needs: dict[str, list[str]]) -> dict[str, int]:
    """How many steps up from the ground: 0 needs nothing."""
    out: dict[str, int] = {}

    def visit(i: str) -> int:
        if i not in out:
            out[i] = 1 + max((visit(n) for n in needs[i]), default=-1)
        return out[i]

    for i in needs:
        visit(i)
    return out


def _without_cycles(needs: dict[str, list[str]]) -> dict[str, list[str]]:
    """Skills are listed from the ground up, so in a circle the need that points forward is the mistaken one."""
    order = {s: n for n, s in enumerate(needs)}
    out: dict[str, list[str]] = {i: [] for i in needs}

    def rests_on(i: str, n: str) -> bool:
        return i == n or any(rests_on(deeper, n) for deeper in out[i])

    for i, n in sorted(((i, n) for i in needs for n in needs[i]), key=lambda e: order[e[1]] > order[e[0]]):
        if not rests_on(n, i):
            out[i].append(n)
    return out


def _direct(needs: dict[str, list[str]]) -> dict[str, list[str]]:
    """Leave out a need that another need already brings: a line that says nothing new only makes the tree harder to read."""
    beneath = under(needs)
    return {i: [n for n in own if not any(n in beneath[other] for other in own if other != n)] for i, own in needs.items()}


def sound(planned: Sequence[PlannedSkill], at_most: int = MAX_SKILLS) -> list[Skill]:
    """The planned skills as a tree that holds: raises ``UnusableTree`` when too little of it is left."""
    skills: list[Skill] = []
    id_of: dict[str, str] = {}
    for p in planned:
        name = " ".join(p.name.split())[:MAX_NAME_CHARS]
        if not name:
            continue
        twin = next((s for s in skills if same_concept(s.name, name)), None)
        if twin is None and len(skills) < at_most:
            taken = {s.id for s in skills}
            base = slug(name)
            made = next(i for i in (base, *(f"{base}-{n}" for n in range(2, 99))) if i not in taken)
            twin = Skill(id=made, name=name, gist=" ".join(p.gist.split())[:MAX_GIST_CHARS],
                         concepts=list(dict.fromkeys(c.strip() for c in p.concepts if c.strip()))[:MAX_CONCEPTS])
            skills.append(twin)
        if twin is not None:
            for handle in (p.key, p.name):
                id_of.setdefault(handle.strip().lower(), twin.id)
    if len(skills) < MIN_SKILLS:
        raise UnusableTree(f"only {len(skills)} usable skills")

    needs: dict[str, list[str]] = {s.id: [] for s in skills}
    for p in planned:
        me = id_of.get(p.key.strip().lower())
        for n in p.needs:
            other = id_of.get(n.strip().lower())
            if me and other and other != me and other not in needs[me]:
                needs[me].append(other)
    needs = _direct(_without_cycles(needs))
    needs = {i: own[:MAX_NEEDS] for i, own in needs.items()}

    # One goal: the last skill nothing else needs. Other loose ends lead to it too.
    needed = {n for own in needs.values() for n in own}
    ends = [s.id for s in skills if s.id not in needed]
    goal = max(ends, key=lambda i: (len(under(needs)[i]), [s.id for s in skills].index(i)))
    needs[goal] += [i for i in ends if i != goal and needs[i]]
    for i in ends:  # needs nothing and nothing needs it: a first step towards the goal
        if i != goal and i not in needs[goal]:
            needs[goal].append(i)
    needs = _direct(needs)

    at = levels(needs)
    order = {s.id: n for n, s in enumerate(skills)}
    for s in skills:
        s.needs = needs[s.id]
    return sorted(skills, key=lambda s: (s.id == goal, at[s.id], order[s.id]))


def carry_over(old: Iterable[Skill], new: Sequence[Skill]) -> None:
    """After a change of plan, a skill that is still there keeps what was learned of it."""
    before, done = list(old), set()
    for same in (lambda was, now: was.id == now.id, lambda was, now: same_concept(was.name, now.name)):
        for skill in new:
            was = None if skill.id in done else next((s for s in before if same(s, skill)), None)
            if was is not None:
                before.remove(was)
                done.add(skill.id)
                for what in ("probe", "probed", "tests", "project_id", "checks", "waived"):
                    setattr(skill, what, getattr(was, what))


# --- changing a tree by hand ---


def _as_planned(skill: Skill) -> PlannedSkill:
    return PlannedSkill(key=skill.id, name=skill.name, gist=skill.gist, concepts=skill.concepts, needs=skill.needs)


def graft(tree: SkillTree, new: Sequence[PlannedSkill], before: Iterable[str] = ()) -> list[Skill]:
    """The tree's skills with new ones among them. ``before``: skills there already that from now on need the new ones."""
    planned = [_as_planned(s) for s in tree.skills]
    waiting = {b.strip().lower() for b in before}
    for p in planned:
        if p.key in waiting:
            p.needs = [*p.needs, *(n.key for n in new)]
    grown = sound([*planned, *new], MAX_GROWN)
    carry_over(tree.skills, grown)
    return grown


def without(tree: SkillTree, skill_id: str) -> list[Skill]:
    """The tree's skills but one. What rested on it rests on what it rested on."""
    gone = tree.skill(skill_id)
    planned = [_as_planned(s) for s in tree.skills if s.id != skill_id]
    for p in planned:
        if gone is not None and skill_id in p.needs:
            p.needs = [*(n for n in p.needs if n != skill_id), *gone.needs]
    left = sound(planned, MAX_GROWN)
    carry_over(tree.skills, left)
    return left
