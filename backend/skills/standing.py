"""What the student has of each skill, worked out afresh on every read.

Nothing here is stored: a test passed in the tree, answers given in any lecture and the placement questions are the
evidence, and what rests on what carries it down the tree. Someone who can do backpropagation can do the chain rule.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Literal, Optional, Sequence

from pydantic import BaseModel, Field

from backend.curriculum.models import Assignment
from backend.knowledge.graph import GROWING, SOLID, Concept, KnowledgeMap, Tier, tier_of
from backend.knowledge.names import keys, same_concept
from backend.skills.placement import MAX_QUESTIONS, asked, undecided
from backend.skills.tree import Skill, SkillTree, levels, under

Because = Literal["test", "lessons", "placement", "above"]
PLACED_SCORE = 60  # one question answered right: enough to build on, not proof
MOSTLY_TESTED = 0.6  # share of a skill's ideas that must have been asked about before answers in lessons make it solid
_RANK: dict[Tier, int] = {"new": 0, "shaky": 1, "growing": 2, "solid": 3}


class Met(BaseModel):
    """A place in another topic that taught some of this skill."""

    project_id: str
    topic: str
    chapter: str
    slide: int


class SkillView(BaseModel):
    id: str
    name: str
    gist: str
    concepts: list[str]
    needs: list[str]
    level: int  # steps up from the ground
    score: int = 0
    tier: Tier = "new"
    because: Optional[Because] = None  # what the tier rests on
    via: Optional[str] = None  # "above": the skill that shows it
    ready: bool = False  # everything it needs is there
    missing: list[str] = Field(default_factory=list)  # ids of needs that aren't
    project_id: Optional[str] = None  # its own lecture, when it still exists
    met: list[Met] = Field(default_factory=list)
    test: Optional[dict] = None  # an open or the latest graded test, as the browser may see it


class TreeView(BaseModel):
    tree_id: str
    goal: str
    title: str
    skills: list[SkillView]
    next_id: Optional[str] = None
    solid: int
    placed: bool  # a placement question has been answered
    unknown: int  # skills that placement questions could still settle; 0 when it is over


def latest_graded(skill: Skill) -> Optional[Assignment]:
    return next((t for t in reversed(skill.tests) if t.status == "graded"), None)


def open_test(skill: Skill) -> Optional[Assignment]:
    return skill.tests[-1] if skill.tests and skill.tests[-1].status == "open" else None


def _index(knowledge: KnowledgeMap) -> dict[str, list[tuple[str, Concept]]]:
    out: dict[str, list[tuple[str, Concept]]] = defaultdict(list)
    for concept in knowledge.concepts:
        for name in {concept.name, *(p.name for p in concept.places)}:
            for key in keys(name):
                out[key].append((name, concept))
    return out


def _known_as(term: str, index: dict[str, list[tuple[str, Concept]]]) -> Optional[Concept]:
    return next((c for key in keys(term) for name, c in index.get(key, ()) if same_concept(term, name)), None)


def _from_lessons(ideas: Sequence[Optional[Concept]]) -> tuple[int, Tier]:
    """Answers given in lectures. How well those went sets the tier; how much was asked about limits it."""
    tested = [c for c in ideas if c is not None and c.attempts]
    if not tested:
        return 0, "new"
    mean = sum(c.score for c in tested) / len(tested)
    share = len(tested) / len(ideas)
    tier = tier_of(round(mean), 1)
    if tier == "solid" and share < MOSTLY_TESTED:
        tier = "growing"
    return round(mean * (share if tier != "solid" else 1)), tier


def _own(skill: Skill, ideas: Sequence[Optional[Concept]]) -> tuple[int, Tier, Optional[Because]]:
    """The strongest evidence about the skill itself. A test that went badly is not talked over by an older lucky answer."""
    score, tier = _from_lessons(ideas)
    best: tuple[int, Tier, Optional[Because]] = (score, tier, "lessons" if tier != "new" else None)
    test = latest_graded(skill)
    if test is not None:
        points = round((test.score or 0) * 100)
        if tier_of(points, 1) == "solid" or best[1] == "new" or points > score:
            return points, tier_of(points, 1), "test"
        return (min(score, SOLID - 1), "growing", "lessons") if tier == "solid" else best  # better since, but not shown yet
    if skill.probed and _RANK[tier] < _RANK["growing"]:
        return PLACED_SCORE, "growing", "placement"
    return best


def read_tree(tree: SkillTree, knowledge: KnowledgeMap) -> TreeView:
    index = _index(knowledge)
    lecture: dict[str, list[Concept]] = defaultdict(list)
    for concept in knowledge.concepts:
        for pid in {p.project_id for p in concept.places}:
            lecture[pid].append(concept)
    topics = {t.project_id for t in knowledge.topics}

    needs = {s.id: s.needs for s in tree.skills}
    at, beneath = levels(needs), under(needs)
    views: dict[str, SkillView] = {}
    for s in tree.skills:
        known = [_known_as(term, index) for term in s.concepts]
        mine = s.project_id if s.project_id in topics else None
        ideas = lecture[mine] if mine and any(c.attempts for c in lecture[mine]) else known
        score, tier, because = _own(s, ideas)
        met: dict[tuple[str, str], Met] = {}
        for concept in known:
            for p in concept.places if concept else ():
                if p.project_id != mine:
                    met.setdefault((p.project_id, p.chapter_id), Met(project_id=p.project_id, topic=p.topic, chapter=p.chapter, slide=p.slide))
        test = open_test(s) or latest_graded(s)
        views[s.id] = SkillView(id=s.id, name=s.name, gist=s.gist, concepts=s.concepts, needs=s.needs, level=at[s.id], score=score, tier=tier,
                                because=because, project_id=mine, met=list(met.values())[:3], test=test.public() if test else None)

    # What someone can do shows what it rests on, unless they were asked about that very skill and couldn't. One missed
    # placement question gives way to a passed test above it.
    tested = {s.id for s in tree.skills if latest_graded(s) is not None}
    missed = {s.id for s in tree.skills if s.probed is False}
    for s in tree.skills:
        top = views[s.id]
        if top.because not in ("test", "placement") or _RANK[top.tier] < _RANK["growing"]:
            continue
        for i in beneath[s.id]:
            v = views[i]
            if _RANK[v.tier] < _RANK[top.tier] and i not in tested and (top.because == "test" or i not in missed):
                v.score, v.tier, v.because, v.via = max(v.score, min(top.score, 100)), top.tier, "above", s.name
    for v in views.values():
        v.missing = [n for n in v.needs if _RANK[views[n].tier] < _RANK["growing"]]
        v.ready = not v.missing

    order = [views[s.id] for s in tree.skills]
    have = {v.id for v in order if _RANK[v.tier] >= _RANK["growing"]}
    left = len(undecided(tree, have)) if asked(tree) < MAX_QUESTIONS else 0
    return TreeView(tree_id=tree.tree_id, goal=tree.goal, title=tree.title, skills=order, next_id=_next(order, beneath),
                    solid=sum(v.tier == "solid" for v in order), placed=asked(tree) > 0, unknown=left)


def _next(views: Sequence[SkillView], beneath: dict[str, set[str]]) -> Optional[str]:
    """What to do now: finish what is under way, then the ready skill that the most others are waiting for."""
    open_ = [v for v in views if v.ready and v.tier != "solid"]
    waiting = {v.id: sum(v.id in beneath[o.id] and o.tier in ("new", "shaky") for o in views) for v in open_}
    # A placed skill is good enough to build on: new ground first.
    best = min(open_, key=lambda v: (not (v.project_id and v.tier != "growing"), v.tier == "growing", v.level, -waiting[v.id]), default=None)
    return best.id if best else None


def tier_words(view: SkillView) -> str:
    return {"solid": "solid", "growing": "getting there", "shaky": "shaky", "new": "not learned yet"}[view.tier]


assert GROWING <= PLACED_SCORE < SOLID
