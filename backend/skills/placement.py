"""Find where a student stands in a tree by asking as little as possible.

One question answered right says they have everything under that skill too; one answered wrong says they don't have what
rests on it. So the best question is the one that settles the most whichever way it goes, like halving a list, and five or
six questions place someone in a tree of sixteen skills (``tests/test_skills.py`` measures it).
"""

from __future__ import annotations

from typing import Optional

from backend.skills.tree import Skill, SkillTree, under

MAX_QUESTIONS = 6


def undecided(tree: SkillTree, known: set[str]) -> list[Skill]:
    """Skills the answers so far say nothing about. ``known``: those the student already shows elsewhere."""
    beneath = under({s.id: s.needs for s in tree.skills})
    have = set(known) | {s.id for s in tree.skills if s.probed}
    have |= {i for h in list(have) for i in beneath.get(h, ())}
    lack = {s.id for s in tree.skills if s.probed is False}
    return [s for s in tree.skills if s.id not in have and s.id not in lack and not beneath[s.id] & lack]


def asked(tree: SkillTree) -> int:
    return sum(s.probed is not None for s in tree.skills)


def next_question(tree: SkillTree, known: set[str]) -> Optional[Skill]:
    if asked(tree) >= MAX_QUESTIONS:
        return None
    left = undecided(tree, known)
    ids = {s.id for s in left}
    beneath = under({s.id: s.needs for s in tree.skills})

    def settles(s: Skill) -> tuple[int, int]:
        if_right = 1 + len(beneath[s.id] & ids)
        if_wrong = 1 + sum(s.id in beneath[i] for i in ids)
        return min(if_right, if_wrong), if_right + if_wrong

    askable = [s for s in left if s.probe is not None]
    return max(askable, key=settles, default=None)
