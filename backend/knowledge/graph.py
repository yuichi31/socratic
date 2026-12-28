"""The knowledge map, computed from the projects each time it is read: nothing here is stored, so it can't go stale."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Iterable, Literal, Optional, Sequence

from pydantic import BaseModel, Field

from backend.knowledge.names import keys, same_concept
from backend.state.models import ProjectState

MAX_CONCEPTS_PER_CHAPTER = 8
SOLID, GROWING = 80, 45  # scores out of 100
MAX_ELSEWHERE = 6
MAX_RECORD = 12

LinkKind = Literal["builds_on", "like"]
Tier = Literal["new", "shaky", "growing", "solid"]


class Place(BaseModel):
    """Where a concept is taught."""

    project_id: str
    topic: str
    chapter_id: str
    chapter: str
    slide: int  # the chapter's first slide
    name: str  # what this topic calls it
    score: int = 0
    attempts: int = 0
    seen_at: Optional[str] = None  # the last answer about it, ISO-8601


class Concept(BaseModel):
    id: str
    name: str
    places: list[Place]
    score: int = 0
    attempts: int = 0
    tier: Tier = "new"
    mistakes: list[str] = Field(default_factory=list)  # open misconceptions about it
    past: list[str] = Field(default_factory=list)  # what the student got wrong once and has since put right
    seen_at: Optional[str] = None


class Link(BaseModel):
    """``a`` builds on ``b``, or ``a`` is like ``b``: the same idea in another setting."""

    a: str
    b: str
    kind: LinkKind
    why: str = ""


class Topic(BaseModel):
    project_id: str
    title: str
    concepts: list[str]  # ids, in the order they are taught


class KnowledgeMap(BaseModel):
    topics: list[Topic] = Field(default_factory=list)
    concepts: list[Concept] = Field(default_factory=list)
    links: list[Link] = Field(default_factory=list)


class StoredLink(BaseModel):
    """A connection the linker found, between names as their topics use them."""

    a_project: str
    a_name: str
    b_project: str
    b_name: str
    kind: Literal["same", "builds_on", "like"]
    why: str = ""


def places_of(project: ProjectState) -> list[Place]:
    out: list[Place] = []
    for chapter in project.syllabus:
        scores = {c.name.strip().lower(): c for c in chapter.concepts}
        names = list(dict.fromkeys([*chapter.key_concepts, *(c.name for c in chapter.concepts)]))
        for name in names[:MAX_CONCEPTS_PER_CHAPTER]:
            seen = scores.get(name.strip().lower())
            out.append(Place(project_id=project.project_id, topic=project.title or project.project_id, chapter_id=chapter.chapter_id,
                             chapter=chapter.title, slide=chapter.slide_range[0], name=name.strip(),
                             score=seen.score if seen else 0, attempts=seen.attempts if seen else 0,
                             seen_at=seen.last_assessed_at if seen else None))
    return out


def tier_of(score: int, attempts: int) -> Tier:
    if attempts == 0:
        return "new"
    return "solid" if score >= SOLID else "growing" if score >= GROWING else "shaky"


class _Groups:
    """Union-find over places."""

    def __init__(self, n: int) -> None:
        self.up = list(range(n))

    def top(self, i: int) -> int:
        while self.up[i] != i:
            self.up[i] = self.up[self.up[i]]
            i = self.up[i]
        return i

    def join(self, i: int, j: int) -> None:
        a, b = self.top(i), self.top(j)
        self.up[max(a, b)] = min(a, b)


def _merge(places: Sequence[Place], stored: Iterable[StoredLink]) -> _Groups:
    groups = _Groups(len(places))
    by_key: dict[str, list[int]] = defaultdict(list)
    for i, place in enumerate(places):
        for key in keys(place.name):
            by_key[key].append(i)
    tried: set[tuple[int, int]] = set()
    for bucket in by_key.values():
        for at, i in enumerate(bucket):
            for j in bucket[at + 1 :]:
                if (i, j) not in tried:
                    tried.add((i, j))
                    if same_concept(places[i].name, places[j].name):
                        groups.join(i, j)
    where = {(p.project_id, p.name.lower()): i for i, p in enumerate(places)}
    for link in stored:
        i, j = where.get((link.a_project, link.a_name.lower())), where.get((link.b_project, link.b_name.lower()))
        if link.kind == "same" and i is not None and j is not None:
            groups.join(i, j)
    return groups


def _best_name(names: Sequence[str]) -> str:
    """The shortest one that isn't only an acronym."""
    plain = [re.sub(r"\s*\([^()]*\)", "", n).strip() or n for n in names]
    spelled = [n for n in plain if not n.isupper()] or plain
    name = min(spelled, key=len)
    return name[:1].upper() + name[1:]


def build_map(projects: Sequence[ProjectState], stored: Sequence[StoredLink] = ()) -> KnowledgeMap:
    projects = [p for p in projects if p.syllabus]
    places = [place for project in projects for place in places_of(project)]
    groups = _merge(places, stored)
    members: dict[int, list[Place]] = defaultdict(list)
    for i, place in enumerate(places):
        members[groups.top(i)].append(place)

    concepts, id_of = [], {}
    for top, at in members.items():
        tested = sum(p.attempts for p in at)
        score = round(sum(p.score * p.attempts for p in at) / tested) if tested else 0
        concept = Concept(id=f"c{top}", name=_best_name([p.name for p in at]), places=at, score=score, attempts=tested,
                          tier=tier_of(score, tested), seen_at=max((p.seen_at for p in at if p.seen_at), default=None))
        concepts.append(concept)
        for p in at:
            id_of[(p.project_id, p.name.lower())] = concept.id
    by_id = {c.id: c for c in concepts}
    for project in projects:
        for m in project.misconceptions:
            for concept in concepts:
                if any(p.project_id == project.project_id for p in concept.places) and same_concept(concept.name, m.concept):
                    (concept.mistakes if m.status == "open" else concept.past).append(m.description)

    links, known = [], set()
    for link in stored:
        a, b = id_of.get((link.a_project, link.a_name.lower())), id_of.get((link.b_project, link.b_name.lower()))
        if link.kind == "same" or a is None or b is None or a == b or frozenset((a, b)) in known:
            continue
        known.add(frozenset((a, b)))
        links.append(Link(a=a, b=b, kind=link.kind, why=link.why))
    topics = [Topic(project_id=p.project_id, title=p.title or p.project_id,
                    concepts=list(dict.fromkeys(id_of[(p.project_id, x.name.lower())] for x in places if x.project_id == p.project_id)))
              for p in projects]
    return KnowledgeMap(topics=topics, concepts=[by_id[k] for k in by_id], links=links)


_SAYS = {"solid": "solid", "growing": "partly there", "shaky": "shaky", "new": "taught, not tested yet"}


def elsewhere(project_id: str, chapter_id: Optional[str], knowledge: KnowledgeMap) -> list[str]:
    """What the student's other topics say about this chapter's concepts, for the tutor. Tested knowledge first."""
    by_id = {c.id: c for c in knowledge.concepts}
    here = [c for c in knowledge.concepts if any(p.project_id == project_id and p.chapter_id == chapter_id for p in c.places)]
    found: list[tuple[int, str]] = []
    for concept in here:
        others = [p for p in concept.places if p.project_id != project_id]
        if others:
            tested = [p for p in others if p.attempts]
            place = max(tested or others, key=lambda p: (p.attempts, p.score))
            found.append((0 if tested else 2, f'{concept.name}: also in "{place.topic}" ({_SAYS[tier_of(place.score, place.attempts)]})'))
        for link in knowledge.links:
            if concept.id not in (link.a, link.b):
                continue
            other = by_id[link.b if link.a == concept.id else link.a]
            place = next((p for p in other.places if p.project_id != project_id), None)
            if place is None:
                continue
            how = "is like" if link.kind == "like" else "builds on" if link.a == concept.id else "leads to"
            why = f": {link.why}" if link.why else ""
            found.append((1 if other.attempts else 3, f'{concept.name} {how} {other.name} from "{place.topic}" ({_SAYS[other.tier]}){why}'))
    return [line for _, line in sorted(found, key=lambda f: f[0])[:MAX_ELSEWHERE]]


def record(knowledge: KnowledgeMap) -> str:
    """The student's record in a sentence or two, for whoever plans their next lecture."""
    tested = sorted((c for c in knowledge.concepts if c.attempts), key=lambda c: -c.attempts)
    solid = [c.name for c in tested if c.tier == "solid"][:MAX_RECORD]
    shaky = [c.name for c in tested if c.tier == "shaky" or c.mistakes][:MAX_RECORD]
    parts = []
    if solid:
        parts.append(f"Solid from other topics: {', '.join(solid)}.")
    if shaky:
        parts.append(f"Still shaky: {', '.join(shaky)}.")
    return " ".join(parts)
