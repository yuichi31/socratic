"""Anki import file: review cards as a tab-separated text file. Pure; no I/O.

Anki reads the ``#`` header lines as settings: tab separator, HTML allowed in
fields, and the third column holds the tags. Fields are HTML, so ``<``, ``>``
and ``&`` are escaped, and line breaks become ``<br>`` so a card keeps its
layout while each card stays on one line.
"""

from __future__ import annotations

import html
import re
from typing import Iterable, Protocol

ANKI_TAG_ROOT = "socratic"
HEADER = ("#separator:tab", "#html:true", "#tags column:3")
_LINE_BREAK = re.compile(r"\r\n|\r|\n")
_SLUG_GAPS = re.compile(r"[^a-z0-9]+")


class ExportableCard(Protocol):
    project_id: str
    concept: str
    front: str
    back: str


def anki_field(text: str) -> str:
    escaped = html.escape(text or "", quote=False)
    return _LINE_BREAK.sub("<br>", escaped).replace("\t", " ")


def tag_slug(name: str) -> str:
    return _SLUG_GAPS.sub("-", (name or "").lower()).strip("-")


def card_tags(project_id: str, concept: str) -> str:
    tags = [f"{ANKI_TAG_ROOT}::{tag_slug(project_id)}"]
    concept_slug = tag_slug(concept)
    if concept_slug:
        tags.append(f"{ANKI_TAG_ROOT}::{concept_slug}")
    return " ".join(tags)


def anki_tsv(cards: Iterable[ExportableCard]) -> str:
    lines = list(HEADER)
    for card in cards:
        lines.append("\t".join((anki_field(card.front), anki_field(card.back), card_tags(card.project_id, card.concept))))
    return "\n".join(lines) + "\n"
