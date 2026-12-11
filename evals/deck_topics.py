"""The fixed topic set for the lecture quality suite: what each deck is asked to teach.

``deck_topics.json`` holds the topics; this module owns their shape and checks
them (known depth and length, unique ids, a non-empty prompt). It is pure
validation: reading the file is the only I/O, and the runner does that.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional, get_args

from backend.authoring.plan_prompts import LENGTHS
from backend.state.models import Depth

DEPTHS: tuple[str, ...] = get_args(Depth)
TOPICS_FILE = Path(__file__).with_name("deck_topics.json")
REQUIRED_KEYS = ("id", "prompt", "depth", "length")


@dataclass(frozen=True)
class Topic:
    id: str
    prompt: str
    depth: Depth
    length: str
    notes: str = ""


def parse_topics(raw: Any) -> list[Topic]:
    """Validate the decoded JSON. Raises ``ValueError`` naming the first problem found."""
    if not isinstance(raw, list) or not raw:
        raise ValueError("the topics file must be a non-empty JSON list")
    topics: list[Topic] = []
    seen: set[str] = set()
    for position, entry in enumerate(raw, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"topic {position} is not an object")
        missing = [key for key in REQUIRED_KEYS if not str(entry.get(key, "")).strip()]
        if missing:
            raise ValueError(f"topic {position} is missing {', '.join(missing)}")
        topic_id = str(entry["id"]).strip()
        if topic_id in seen:
            raise ValueError(f"topic id {topic_id!r} is used twice")
        seen.add(topic_id)
        if entry["depth"] not in DEPTHS:
            raise ValueError(f"topic {topic_id!r} has depth {entry['depth']!r}; expected one of {', '.join(DEPTHS)}")
        if entry["length"] not in LENGTHS:
            raise ValueError(f"topic {topic_id!r} has length {entry['length']!r}; expected one of {', '.join(LENGTHS)}")
        topics.append(Topic(
            id=topic_id, prompt=str(entry["prompt"]).strip(), depth=entry["depth"], length=entry["length"],
            notes=str(entry.get("notes") or ""),
        ))
    return topics


def load_topics(path: Optional[Path] = None) -> list[Topic]:
    return parse_topics(json.loads((path or TOPICS_FILE).read_text(encoding="utf-8")))


def select_topics(topics: list[Topic], ids: Optional[list[str]]) -> list[Topic]:
    """The topics named in ``ids`` (in the order given), or all of them. Raises on an unknown id."""
    if not ids:
        return list(topics)
    by_id = {t.id: t for t in topics}
    unknown = [i for i in ids if i not in by_id]
    if unknown:
        raise ValueError(f"unknown topic id(s): {', '.join(unknown)}")
    return [by_id[i] for i in ids]
