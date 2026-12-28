"""What the student has of each skill, worked out afresh on every read.

Nothing here is stored: a test passed in the tree, answers given in practice or in any lecture and the placement
questions are the evidence, and what rests on what carries it down the tree. Someone who can do backpropagation can do
the chain rule.

What was learned also fades. A skill stays fresh for a while after the last time it was shown, and for longer each time
that goes well; after that it is still the student's, but marked as fading, and practice asks about it first.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional, Sequence

from pydantic import BaseModel, Field

from backend.curriculum.models import Assignment
from backend.knowledge.graph import GROWING, SOLID, Concept, KnowledgeMap, Tier, tier_of
from backend.knowledge.names import keys, same_concept
from backend.skills.placement import MAX_QUESTIONS, asked, undecided
from backend.skills.tree import RIGHT, Skill, SkillTree, levels, under

Because = Literal["test", "practice", "lessons", "placement", "said", "above"]
PLACED_SCORE = 60  # one question answered right: enough to build on, not proof
MOSTLY_TESTED = 0.6  # share of a skill's ideas that must have been asked about before answers in lessons make it solid
CHECKS_FOR_SOLID = 3  # right answers in a row, on the way up without a test
SLIPPED = 30  # the score of a skill that was only placed, after a wrong answer in practice
FIRST_STAY_DAYS, STAY_GROWS, LONGEST_STAY_DAYS = 10, 2.2, 180
_RANK: dict[Tier, int] = {"new": 0, "shaky": 1, "growing": 2, "solid": 3}


class Met(BaseModel):
    """A place in another topic that taught some of this skill."""

    project_id: str
    topic: str
    chapter: str
    slide: int


class Idea(BaseModel):
    """One of the terms a skill covers, and what the knowledge map says about it."""

    name: str
    on_map: Optional[str] = None  # the concept's id there
    score: int = 0
    tier: Tier = "new"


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
    ideas: list[Idea] = Field(default_factory=list)  # its concepts, one by one
    on_map: list[str] = Field(default_factory=list)  # every concept of the map that belongs to it, also from its lecture
    waived: bool = False
    seen_at: Optional[str] = None  # when it was last shown
    fading: bool = False


class TreeView(BaseModel):
    tree_id: str
    goal: str
    title: str
    skills: list[SkillView]
    next_id: Optional[str] = None
    solid: int
    fading: int = 0
    touched_at: str = ""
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
    if _RANK[tier] < _RANK["growing"] and (skill.probed or skill.waived):
        return PLACED_SCORE, "growing", "placement" if skill.probed else "said"
    return best


def _slipped(skill: Skill) -> bool:
    """The last thing they were asked about it went wrong, in practice."""
    test = latest_graded(skill)
    return bool(skill.checks) and not skill.checks[-1].right and (test is None or skill.checks[-1].at > (test.graded_at or ""))


def _with_practice(skill: Skill, own: tuple[int, Tier, Optional[Because]]) -> tuple[int, Tier, Optional[Because]]:
    """Answers in practice since the last test: a wrong one takes the shine off until the next right one."""
    score, tier, because = own
    test = latest_graded(skill)
    since = [c for c in skill.checks if test is None or c.at > (test.graded_at or "")]
    if not since:
        return own
    if not since[-1].right:
        if tier == "solid":
            return SOLID - 1, "growing", "practice"
        return (SLIPPED, "shaky", "practice") if because in (None, "placement", "said") else own
    run = 0
    for c in reversed(since):
        if not c.right:
            break
        run += 1
    if tier != "solid" and run >= CHECKS_FOR_SOLID:
        return max(score, 90), "solid", "practice"
    return (PLACED_SCORE, "growing", "practice") if _RANK[tier] < _RANK["growing"] else own


def _stays_until(skill: Skill, ideas: Sequence[Optional[Concept]]) -> tuple[Optional[str], Optional[datetime]]:
    """When the skill was last shown, and until when that is good for. Showing it twice on one day counts once."""
    shown = [(t.graded_at, (t.score or 0) >= RIGHT) for t in skill.tests if t.status == "graded" and t.graded_at] + [(c.at, c.right) for c in skill.checks]
    lessons = max((c.seen_at for c in ideas if c is not None and c.seen_at and c.tier in ("growing", "solid")), default=None)
    if lessons:
        shown.append((lessons, True))
    shown.sort()
    days: list[str] = []  # days it went well since it last went wrong
    for at, right in shown:
        days = [*days, at[:10]] if right else []
    good = len(set(days))
    if not good:
        return None, None
    last = max(at for at, right in shown if right)
    stay = min(FIRST_STAY_DAYS * STAY_GROWS ** (good - 1), LONGEST_STAY_DAYS)
    try:
        return last, _date(last) + timedelta(days=stay)
    except ValueError:  # a date from somewhere else that isn't one
        return None, None


def _date(text: str) -> datetime:
    at = datetime.fromisoformat(text)
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


def read_tree(tree: SkillTree, knowledge: KnowledgeMap, now: Optional[datetime] = None) -> TreeView:
    now = now or datetime.now(timezone.utc)
    index = _index(knowledge)
    lecture: dict[str, list[Concept]] = defaultdict(list)
    answered: set[str] = set()  # lectures in which something was asked: until then, what they share with others proves nothing
    for concept in knowledge.concepts:
        for pid in {p.project_id for p in concept.places}:
            lecture[pid].append(concept)
        answered.update(p.project_id for p in concept.places if p.attempts)
    topics = {t.project_id for t in knowledge.topics}

    needs = {s.id: s.needs for s in tree.skills}
    at, beneath = levels(needs), under(needs)
    views: dict[str, SkillView] = {}
    until: dict[str, Optional[datetime]] = {}
    for s in tree.skills:
        known = [_known_as(term, index) for term in s.concepts]
        mine = s.project_id if s.project_id in topics else None
        ideas = lecture[mine] if mine in answered else known
        score, tier, because = _with_practice(s, _own(s, ideas))
        seen_at, until[s.id] = _stays_until(s, ideas)
        met: dict[tuple[str, str], Met] = {}
        for concept in known:
            for p in concept.places if concept else ():
                if p.project_id != mine:
                    met.setdefault((p.project_id, p.chapter_id), Met(project_id=p.project_id, topic=p.topic, chapter=p.chapter, slide=p.slide))
        test = open_test(s) or latest_graded(s)
        views[s.id] = SkillView(id=s.id, name=s.name, gist=s.gist, concepts=s.concepts, needs=s.needs, level=at[s.id], score=score, tier=tier,
                                because=because, project_id=mine, met=list(met.values())[:3], test=test.public() if test else None,
                                ideas=[Idea(name=term, on_map=c.id if c else None, score=c.score if c else 0, tier=c.tier if c else "new")
                                       for term, c in zip(s.concepts, known)],
                                on_map=list(dict.fromkeys(c.id for c in [*known, *(lecture[mine] if mine else ())] if c)),
                                waived=s.waived, seen_at=seen_at)

    # What someone can do shows what it rests on, unless they were asked about that very skill and couldn't. One missed
    # placement question gives way to a passed test above it.
    tested = {s.id for s in tree.skills if latest_graded(s) is not None or _slipped(s)}
    missed = {s.id for s in tree.skills if s.probed is False}
    for s in tree.skills:
        top = views[s.id]
        if top.because not in ("test", "practice", "placement", "said") or _RANK[top.tier] < _RANK["growing"]:
            continue
        for i in beneath[s.id]:
            v = views[i]
            if _RANK[v.tier] < _RANK[top.tier] and i not in tested and (top.because in ("test", "practice") or i not in missed):
                v.score, v.tier, v.because, v.via = max(v.score, min(top.score, 100)), top.tier, "above", s.name
            mine, theirs = until[i], until[s.id]
            if theirs is not None and (mine is None or mine < theirs):  # using it keeps it fresh
                until[i], v.seen_at = theirs, top.seen_at
    for v in views.values():
        v.missing = [n for n in v.needs if _RANK[views[n].tier] < _RANK["growing"]]
        v.ready = not v.missing
        v.fading = v.tier in ("growing", "solid") and until[v.id] is not None and until[v.id] < now

    order = [views[s.id] for s in tree.skills]
    have = {v.id for v in order if _RANK[v.tier] >= _RANK["growing"]}
    left = len(undecided(tree, have)) if asked(tree) < MAX_QUESTIONS else 0
    return TreeView(tree_id=tree.tree_id, goal=tree.goal, title=tree.title, skills=order, next_id=_next(order, beneath),
                    solid=sum(v.tier == "solid" for v in order), fading=sum(v.fading for v in order), placed=asked(tree) > 0, unknown=left, touched_at=tree.touched_at or tree.created_at)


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
