"""REST routes for folders: make, change and delete them, move things in and out, and have loose topics sorted."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.api.projects import USER_ID, llm_problem, services
from backend.library.folders import MAX_NAME_CHARS, Folder, FolderExists, FolderNotFound, clean_name
from backend.library.sorter import Loose, Pile, propose
from backend.llm.providers.base import ProviderError
from backend.llm.structured import StructuredOutputError
from backend.services import Services

router = APIRouter(prefix="/api/folders")

IDEAS_SHOWN = 5  # of a topic, to the model that sorts


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_CHARS)
    color: Optional[int] = Field(default=None, ge=0)
    items: list[str] = Field(default_factory=list)  # moved into it at once


class FolderChange(BaseModel):
    name: Optional[str] = Field(default=None, max_length=MAX_NAME_CHARS)
    color: Optional[int] = Field(default=None, ge=0)


class MoveIn(BaseModel):
    items: list[str] = Field(min_length=1)
    folder_id: Optional[str] = None  # None: out of any folder


class PilesIn(BaseModel):
    piles: list[Pile]


def _titles(svc: Services) -> dict[str, str]:
    """Everything that can be in a folder, and what it is called."""
    return {p.project_id: p.title or p.project_id for p in svc.state.list_projects(USER_ID)} | {t.tree_id: t.title for t in svc.trees.list(USER_ID)}


def _folders(svc: Services) -> list[Folder]:
    return svc.folders.list(USER_ID, _titles(svc))


def _name(name: str) -> str:
    clean = clean_name(name)
    if not clean:
        raise HTTPException(422, "Give the folder a name.")
    return clean


@router.get("", response_model=list[Folder])
def list_folders(request: Request):
    return _folders(services(request))


@router.post("", response_model=list[Folder], status_code=201)
def create_folder(body: FolderIn, request: Request):
    svc = services(request)
    try:
        made = svc.folders.create(USER_ID, _name(body.name), body.color)
    except FolderExists as exc:
        raise HTTPException(409, str(exc))
    if body.items:
        svc.folders.move(USER_ID, body.items, made.folder_id)
    return _folders(svc)


@router.post("/move", response_model=list[Folder])
def move_items(body: MoveIn, request: Request):
    svc = services(request)
    try:
        svc.folders.move(USER_ID, body.items, body.folder_id)
    except FolderNotFound:
        raise HTTPException(404, "That folder isn't here any more.")
    return _folders(svc)


@router.post("/proposal", response_model=list[Pile])
async def propose_folders(request: Request):
    """Where the loose topics and trees could go. Nothing moves until it is sent back to /sort."""
    svc = services(request)
    problem = llm_problem(svc)
    if problem:
        raise HTTPException(503, problem)
    folders, titles = _folders(svc), _titles(svc)
    filed = {i for f in folders for i in f.items}
    about = {p.project_id: [c for ch in p.syllabus for c in ch.key_concepts] for p in svc.state.list_projects(USER_ID)}
    loose = [Loose(item_id=i, title=t, about=", ".join(about.get(i, [])[:IDEAS_SHOWN])) for i, t in titles.items() if i not in filed]
    try:
        return await propose(svc.router, loose, folders, titles)
    except StructuredOutputError as exc:
        raise HTTPException(502, f"The model's answer couldn't be used ({exc}). Try again.")
    except ProviderError as exc:
        raise HTTPException(503, str(exc))


@router.post("/sort", response_model=list[Folder])
def sort_into_folders(body: PilesIn, request: Request):
    svc = services(request)
    for pile in body.piles:
        if not pile.items:
            continue
        now = {f.folder_id: f for f in svc.folders.list(USER_ID)}
        there = pile.folder_id if pile.folder_id in now else next((f.folder_id for f in now.values() if f.name.lower() == _name(pile.name).lower()), None)
        svc.folders.move(USER_ID, pile.items, there or svc.folders.create(USER_ID, _name(pile.name)).folder_id)
    return _folders(svc)


@router.patch("/{folder_id}", response_model=list[Folder])
def change_folder(folder_id: str, body: FolderChange, request: Request):
    svc = services(request)
    try:
        svc.folders.change(USER_ID, folder_id, name=_name(body.name) if body.name is not None else None, color=body.color)
    except FolderNotFound:
        raise HTTPException(404, "That folder isn't here any more.")
    except FolderExists as exc:
        raise HTTPException(409, str(exc))
    return _folders(svc)


@router.delete("/{folder_id}", response_model=list[Folder])
def delete_folder(folder_id: str, request: Request):
    """What is in it stays, loose."""
    svc = services(request)
    try:
        svc.folders.delete(USER_ID, folder_id)
    except FolderNotFound:
        raise HTTPException(404, "That folder isn't here any more.")
    return _folders(svc)
