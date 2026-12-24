"""Connections between a topic and the ones before it that no rule can see: the same idea under an unrelated name, an
idea that rests on another, or one that works the same way in a different setting. Three cheap model calls per topic: find, then check twice.

A connection is only worth drawing if a teacher would say it out loud, so the model has to give the shared idea in a
sentence, and is told that finding nothing is a fine answer.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Literal, Optional, Sequence

from pydantic import BaseModel, Field

from backend.knowledge.graph import Place, StoredLink, places_of
from backend.knowledge.names import same_concept
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import ProjectState

log = logging.getLogger(__name__)

LINK_ROLE = "scribe_fast"
MAX_LINKS = 8  # kept for one topic
MAX_CLAIMS = 14  # put forward, before the check
MAX_LIBRARY = 160  # concepts of other topics shown to the model
MAX_WHY_CHARS = 110

SYSTEM = "You know many fields well and see what they share."

SCHEMA = {
    "type": "object",
    "properties": {
        "links": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "first": {"type": "integer"},
                    "then": {"type": "integer"},
                    "kind": {"type": "string", "enum": ["same", "needs", "like"]},
                    "why": {"type": "string"},
                },
                "required": ["first", "then", "kind", "why"],
            },
        }
    },
    "required": ["links"],
}
CHECK_SCHEMA = {
    "type": "object",
    "properties": {
        "verdicts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "number": {"type": "integer"},
                    "reason": {"type": "string"},
                    "verdict": {"type": "string", "enum": ["a_first", "b_first", "same", "alike", "loose", "false"]},
                },
                "required": ["number", "reason", "verdict"],
            },
        }
    },
    "required": ["verdicts"],
}


class _Found(BaseModel):
    first: int
    then: int
    kind: Literal["same", "needs", "like"]
    why: str = ""


class _Reply(BaseModel):
    links: list[_Found] = Field(default_factory=list)


class _Verdict(BaseModel):
    number: int
    reason: str = ""
    verdict: Literal["a_first", "b_first", "same", "alike", "loose", "false"]


class _Verdicts(BaseModel):
    verdicts: list[_Verdict] = Field(default_factory=list)


def prompt(new: Sequence[Place], library: Sequence[Place]) -> str:
    lines, last = ["THE NEW TOPIC"], None
    for i, place in enumerate([*new, *library], 1):
        if i == len(new) + 1:
            lines += ["", "TOPICS THE STUDENT HAS MET BEFORE"]
        if place.project_id != last:
            lines.append(f"{place.topic}:")
            last = place.project_id
        lines.append(f"  {i}. {place.name}")
    return "\n".join([
        *lines,
        "",
        "Which concepts of the new topic connect to ones from the other topics? Go through the new topic's concepts one by one. Every "
        "link joins one number from the new topic with one from another topic.",
        "kind:",
        "- same: one concept under two names (Gaussian, normal distribution).",
        "- needs: `then` is built out of `first` or is one kind of it, so a student meets `first` before `then`: fractions first, then "
        "probability; sorting first, then quicksort. Either of the two can be the new one.",
        "- like: two different things that work by the same mechanism or are the same mathematics in another setting, so knowing one "
        "makes the other easy (the rate of a reaction and the rate of interest are not alike; radioactive decay and a cooling cup are).",
        "why: the shared idea itself, in one plain sentence of at most 14 words that names what is shared.",
        f"Up to {MAX_CLAIMS} links, the most useful first: an expert checks every one afterwards, so include each real one you see. Look "
        "hard for the surprising ones between distant fields: they help most. Leave out anything vague ('both are used in computing', 'both involve rates'). An empty list is a good answer when the "
        "topics have nothing to do with each other.",
    ])


def check_prompt(claims: Sequence[str]) -> str:
    return "\n".join([
        "A teacher sees these connections between things a student has learned:",
        *[f"{i}. {claim}" for i, claim in enumerate(claims, 1)],
        "",
        "Judge each one as an expert in both fields. The notes are shorthand, so don't mark down wording that is short or incomplete: "
        "judge what really holds between A and B. For each give `reason` in at most 12 words, then `verdict`:",
        "- a_first: B is made out of A, relies on it, or is one kind or an example of it, so a student meets A first.",
        "- b_first: the same with A and B swapped.",
        "- same: two names for exactly one thing.",
        "- alike: neither is made out of the other, but the same mechanism or mathematics drives both.",
        "- loose: they share only a word, a theme or a metaphor: a firewall and a castle wall, a market crash and a landslide. Two things "
        "that both have a limit, a cycle, a cost or a threshold are loose too.",
        "- false: they are not connected in any way that helps a student.",
    ])


def _claim(link: StoredLink, swapped: bool = False) -> str:
    a, b = (link.b_name, link.a_name) if swapped else (link.a_name, link.b_name)
    return f"A = {a}; B = {b}. {link.why}"


_SWAPPED = {"a_first": "b_first", "b_first": "a_first"}


def _settled(link: StoredLink, verdict: str) -> Optional[StoredLink]:
    """The connection as the check sees it: which way round, and of which kind. None when it doesn't hold."""
    if verdict == "a_first":  # stored as: a builds on b
        return link.model_copy(update={"kind": "builds_on", "a_project": link.b_project, "a_name": link.b_name, "b_project": link.a_project, "b_name": link.a_name})
    kind = {"b_first": "builds_on", "same": "same", "alike": "like"}.get(verdict)
    return link.model_copy(update={"kind": kind}) if kind else None


async def find_links(router: ModelRouter, project: ProjectState, others: Sequence[ProjectState]) -> list[StoredLink]:
    new = places_of(project)
    library = [p for other in others for p in places_of(other)][:MAX_LIBRARY]
    if not new or not library:
        return []
    reply = await generate_json(router, LINK_ROLE, [TextPart(text=prompt(new, library))], SCHEMA, _Reply,
                                system=SYSTEM, purpose="knowledge.link")
    found = _usable(reply.links, new, library)
    if not found:
        return []
    # Two more looks by the same model, which doesn't see the kind it gave. They drop the loose ones and settle which rests on which.
    # The second has A and B the other way round and the list backwards: an answer that was only a guess rarely survives that.
    async def look(claims: list[str]) -> dict[int, _Verdict]:
        said = await generate_json(router, LINK_ROLE, [TextPart(text=check_prompt(claims))], CHECK_SCHEMA, _Verdicts,
                                   system=SYSTEM, purpose="knowledge.check")
        return {v.number: v for v in said.verdicts}

    verdicts, again = await asyncio.gather(look([_claim(link) for link in found]), look([_claim(link, True) for link in reversed(found)]))
    kept = []
    for i, link in enumerate(found, 1):
        said, other = verdicts.get(i), again.get(len(found) + 1 - i)
        if said and (other is None or said.verdict != _SWAPPED.get(other.verdict, other.verdict)):
            log.info("dropped a connection: %s (%s, then %s)", _claim(link), said.verdict, other.verdict if other else "nothing")
            continue
        settled = _settled(link, said.verdict) if said else None
        if settled:
            kept.append(settled)
        else:
            log.info("dropped a connection: %s (%s)", _claim(link), f"{said.verdict}: {said.reason}" if said else "not judged")
    return kept[:MAX_LINKS]


def _usable(links: Sequence[_Found], new: Sequence[Place], library: Sequence[Place]) -> list[StoredLink]:
    places = [*new, *library]
    out: list[StoredLink] = []
    seen: set[frozenset[int]] = set()
    for found in links[:MAX_CLAIMS]:
        pair = frozenset((found.first, found.then))
        if len(pair) < 2 or min(pair) < 1 or max(pair) > len(places) or pair in seen or (min(pair) <= len(new)) != (max(pair) > len(new)):
            continue
        seen.add(pair)
        a, b = places[found.then - 1], places[found.first - 1]  # a rests on b
        why = " ".join(found.why.split())[:MAX_WHY_CHARS]
        if same_concept(a.name, b.name) or (found.kind != "same" and not why):
            continue  # the map already sees the first kind
        out.append(StoredLink(a_project=a.project_id, a_name=a.name, b_project=b.project_id, b_name=b.name,
                              kind="builds_on" if found.kind == "needs" else found.kind, why=why))
    return out
