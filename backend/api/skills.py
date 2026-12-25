"""REST routes for skill trees: plan one, find where the student stands in it, and test a skill.

A skill's lecture is built by POST /api/projects/generate with ``skill`` set (projects.py).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.api.projects import USER_ID, llm_problem, services
from backend.curriculum.assignments import AssignmentGenerationError
from backend.curriculum.models import Answer
from backend.llm.providers.base import ProviderError
from backend.llm.structured import StructuredOutputError
from backend.skills.service import PlacementAnswer, PlacementQuestion, SkillError, SkillService, UnknownSkill
from backend.skills.standing import TreeView
from backend.skills.store import TreeNotFound
from backend.skills.tree import UnusableTree

router = APIRouter(prefix="/api/trees")

MAX_GOAL_CHARS = 600
MAX_CHANGE_CHARS = 400


class GoalIn(BaseModel):
    goal: str = Field(min_length=3, max_length=MAX_GOAL_CHARS)


class ChangeIn(BaseModel):
    change: str = Field(min_length=2, max_length=MAX_CHANGE_CHARS)


class ChoiceIn(BaseModel):
    choice: Optional[int] = None  # None: "I don't know"


class SkillAnswer(BaseModel):
    text: str = ""
    choice: Optional[int] = None


class SkillAnswersIn(BaseModel):
    answers: dict[str, SkillAnswer]


class PlacementOut(BaseModel):
    question: Optional[PlacementQuestion]  # None: there is nothing left worth asking
    answer: Optional[PlacementAnswer] = None
    tree: TreeView


class TestResultOut(BaseModel):
    test: dict
    tree: TreeView


def _trees(request: Request, needs_model: bool = False) -> SkillService:
    svc = services(request)
    problem = llm_problem(svc) if needs_model else None
    if problem:
        raise HTTPException(503, problem)
    return SkillService(svc, USER_ID)


async def _call(coro):
    try:
        return await coro
    except TreeNotFound:
        raise HTTPException(404, "That tree isn't here any more.")
    except UnknownSkill:
        raise HTTPException(404, "That skill isn't in the tree any more.")
    except SkillError as exc:
        raise HTTPException(409, str(exc))
    except (UnusableTree, AssignmentGenerationError, StructuredOutputError) as exc:
        raise HTTPException(502, f"The model's answer couldn't be used ({exc}). Try again.")
    except ProviderError as exc:
        raise HTTPException(503, str(exc))


async def _sync(fn, *args):
    return fn(*args)


@router.get("", response_model=list[TreeView])
def list_trees(request: Request):
    return _trees(request).list()


@router.post("", response_model=TreeView, status_code=201)
async def plant(body: GoalIn, request: Request):
    return await _call(_trees(request, True).plant(body.goal.strip()))


@router.get("/{tree_id}", response_model=TreeView)
async def get_tree(tree_id: str, request: Request):
    trees = _trees(request)
    return await _call(_sync(lambda: trees.view(trees.s.trees.get(USER_ID, tree_id))))


@router.delete("/{tree_id}", status_code=204)
async def delete_tree(tree_id: str, request: Request) -> None:
    await _call(_sync(services(request).trees.delete, USER_ID, tree_id))


@router.post("/{tree_id}/adjust", response_model=TreeView)
async def adjust(tree_id: str, body: ChangeIn, request: Request):
    return await _call(_trees(request, True).adjust(tree_id, body.change.strip()))


@router.post("/{tree_id}/placement", response_model=PlacementOut)
async def placement_question(tree_id: str, request: Request):
    trees = _trees(request, True)
    question = await _call(trees.question(tree_id))
    return PlacementOut(question=question, tree=trees.view(trees.s.trees.get(USER_ID, tree_id)))


@router.post("/{tree_id}/placement/{skill_id}", response_model=PlacementOut)
async def placement_answer(tree_id: str, skill_id: str, body: ChoiceIn, request: Request):
    answer, tree, question = await _call(_sync(_trees(request).answer, tree_id, skill_id, body.choice))
    return PlacementOut(answer=answer, tree=tree, question=question)


@router.post("/{tree_id}/skills/{skill_id}/test")
async def start_test(tree_id: str, skill_id: str, request: Request) -> dict:
    return (await _call(_trees(request, True).test(tree_id, skill_id))).public()


@router.post("/{tree_id}/skills/{skill_id}/test/{assignment_id}", response_model=TestResultOut)
async def submit_test(tree_id: str, skill_id: str, assignment_id: str, body: SkillAnswersIn, request: Request):
    answers = {k: Answer(text=a.text, choice=a.choice) for k, a in body.answers.items()}
    test, tree = await _call(_trees(request).submit(tree_id, skill_id, assignment_id, answers))
    return TestResultOut(test=test.public(), tree=tree)
