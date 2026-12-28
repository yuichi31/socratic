"""Sorting loose topics into folders: one model call proposes, the student sees it before anything moves."""

from __future__ import annotations

from typing import Optional, Sequence

from pydantic import BaseModel, Field

from backend.library.folders import Folder, clean_name, same_folder
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json

ROLE = "scribe_fast"
MAX_NEW = 5
MAX_ITEMS = 80

SCHEMA = {
    "type": "object",
    "properties": {
        "folders": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"name": {"type": "string"}, "numbers": {"type": "array", "items": {"type": "integer"}}},
                "required": ["name", "numbers"],
            },
        }
    },
    "required": ["folders"],
}


class Loose(BaseModel):
    """A topic or tree that is in no folder."""

    item_id: str
    title: str
    about: str = ""  # a few of its ideas


class Pile(BaseModel):
    """What the proposal puts together."""

    name: str
    folder_id: Optional[str] = None  # set: a folder there already is
    items: list[str]


class _Named(BaseModel):
    name: str
    numbers: list[int] = Field(default_factory=list)


class _Proposal(BaseModel):
    folders: list[_Named] = Field(default_factory=list)


def _prompt(loose: Sequence[Loose], folders: Sequence[Folder], titles: dict[str, str]) -> str:
    lines = ["A student wants these study topics sorted into folders:",
             *(f"{n}. {x.title}" + (f" ({x.about})" if x.about else "") for n, x in enumerate(loose, 1))]
    if folders:
        lines += ["", "Folders they have. Use one of these, with its exact name, wherever a topic belongs there:",
                  *(f'- "{f.name}"' + (f" (in it: {'; '.join(titles[i] for i in f.items[:6] if i in titles)})" if f.items else "") for f in folders)]
    return "\n".join(lines + [
        "",
        f"Name folders by subject, as a school or a bookshop would: Maths, Finance, Machine learning, Biology. 1 or 2 words. At most {MAX_NEW} new "
        "ones, broad enough that later topics fit too. Every number goes in exactly one folder.",
    ])


async def propose(router: ModelRouter, loose: Sequence[Loose], folders: Sequence[Folder], titles: dict[str, str]) -> list[Pile]:
    loose = list(loose)[:MAX_ITEMS]
    if not loose:
        return []
    said = await generate_json(router, ROLE, [TextPart(text=_prompt(loose, folders, titles))], SCHEMA, _Proposal,
                               system="You keep a tidy library. Return only the JSON requested.", purpose="library.sort")
    piles: list[Pile] = []
    placed: set[int] = set()
    for named in said.folders:
        name = clean_name(named.name).strip('"')
        numbers = [n for n in dict.fromkeys(named.numbers) if 1 <= n <= len(loose) and n not in placed]
        if not name or not numbers:
            continue
        old = next((f for f in folders if same_folder(f.name, name) or name.lower().startswith((f.name.lower() + ":", f.name.lower() + " ("))), None)
        pile = next((p for p in piles if (old is not None and p.folder_id == old.folder_id) or same_folder(p.name, name)), None)
        if pile is None:
            if old is None and sum(p.folder_id is None for p in piles) >= MAX_NEW:
                continue  # stays loose
            pile = Pile(name=old.name if old else name[:1].upper() + name[1:], folder_id=old.folder_id if old else None, items=[])
            piles.append(pile)
        placed.update(numbers)
        pile.items += [loose[n - 1].item_id for n in numbers]
    return piles
