"""How good the knowledge map's connections are.

  uv run python -m evals.concept_links            # names: does the matcher in backend/knowledge/names.py merge the right pairs
  uv run python -m evals.concept_links --misses   # and every pair it gets wrong
  uv run python -m evals.concept_links --live     # links: what the model finds between topics (backend/knowledge/linker.py)

The first two are free and offline. ``--live`` makes about two model calls per topic, 26 in all.

Names: tune on the "tune" pairs; the "held_out" score is the one that counts. A wrong merge puts two
different ideas on one spot of the map and misreports what a student knows, so precision matters more than recall:
the score is F0.5.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
from typing import Callable

from backend.knowledge.graph import StoredLink
from backend.knowledge.linker import find_links
from backend.knowledge.names import same_concept
from backend.llm.router import ModelRouter
from backend.state.models import ProjectState, SyllabusNode

PAIRS = json.loads((Path(__file__).parent / "concept_pairs.json").read_text(encoding="utf-8"))
TOPICS = json.loads((Path(__file__).parent / "topic_links.json").read_text(encoding="utf-8"))
BETA = 0.5


def score(match: Callable[[str, str], bool], pairs: list) -> dict:
    hit = wrong = missed = 0
    misses = []
    for a, b, same in pairs:
        got = match(a, b)
        assert got == match(b, a), f"not symmetric: {a} / {b}"
        hit += bool(got and same)
        wrong += bool(got and not same)
        missed += bool(same and not got)
        if got != bool(same):
            misses.append((a, b, "merged" if got else "kept apart"))
    precision = hit / (hit + wrong) if hit + wrong else 1.0
    recall = hit / (hit + missed) if hit + missed else 1.0
    f = (1 + BETA**2) * precision * recall / (BETA**2 * precision + recall) if precision + recall else 0.0
    return {"precision": precision, "recall": recall, "f0.5": f, "misses": misses}


def topics(part: str) -> list[ProjectState]:
    return [
        ProjectState(project_id=title, title=title, syllabus=[SyllabusNode(
            chapter_id="ch_1", title=title, slide_range=(0, 5), key_concepts=names)])
        for title, names in TOPICS[part]["topics"].items()
    ]


def score_links(found: list[StoredLink], part: str) -> dict:
    """``precision``: links a teacher would draw, the right way round. ``recall``: of the ones that should be there."""
    def matches(link: StoredLink, wanted: list) -> bool:
        a, b, kind = wanted
        same_way = (link.a_name, link.b_name) == (a, b)
        if not same_way and (link.a_name, link.b_name) != (b, a):
            return False
        return kind == "any" or (link.kind == kind and (same_way or kind != "builds_on"))

    good, fine = TOPICS[part]["good"], TOPICS[part]["fine"]
    wrong = [link for link in found if not any(matches(link, w) for w in good + fine)]
    missed = [w for w in good if not any(matches(link, w) for link in found)]
    return {"precision": 1 - len(wrong) / len(found) if found else 1.0, "recall": 1 - len(missed) / len(good), "wrong": wrong, "missed": missed}


async def live(part: str, router: ModelRouter) -> list[StoredLink]:
    """Every topic against the others, the way the app does it; a pair found from both sides counts once."""
    everything = topics(part)
    found: dict[frozenset[str], StoredLink] = {}
    for topic in everything:
        for link in await find_links(router, topic, [t for t in everything if t is not topic]):
            found.setdefault(frozenset((link.a_name, link.b_name)), link)
    return list(found.values())


async def report_live(router: ModelRouter) -> None:
    for part in ("tune", "held_out"):
        found = await live(part, router)
        s = score_links(found, part)
        print(f"{part:9} precision {s['precision']:.2f}  recall {s['recall']:.2f}  ({len(found)} links found)")
        for link in s["wrong"]:
            print(f"    wrong:  {link.a_name} / {link.kind} / {link.b_name}: {link.why}")
        for a, b, kind in s["missed"]:
            print(f"    missed: {a} / {kind} / {b}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--misses", action="store_true")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    if args.live:
        from backend.config import get_settings
        from backend.services import Services

        asyncio.run(report_live(Services.from_settings(get_settings()).router))
        return
    for part in ("tune", "held_out"):
        s = score(same_concept, PAIRS[part])
        print(f"{part:9} precision {s['precision']:.2f}  recall {s['recall']:.2f}  F0.5 {s['f0.5']:.3f}  ({len(PAIRS[part])} pairs)")
        if args.misses:
            for a, b, what in s["misses"]:
                print(f"    {what}: {a} / {b}")


if __name__ == "__main__":
    main()
