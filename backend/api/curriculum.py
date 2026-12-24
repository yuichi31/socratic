"""REST routes for Phase 2: outline, calibration, depth, checkpoints, recaps, quick checks, final exam.

Thin: validates input, calls CurriculumService, maps its errors to HTTP codes.
Answers and rubrics never leave the server before grading (``Assignment.public``).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from backend.api.projects import USER_ID, services
from backend.curriculum.assignments import AssignmentGenerationError, QuickCheckKind
from backend.curriculum.service import CurriculumError, CurriculumService, InvalidSubmissionError, Submission
from backend.llm.providers.base import ProviderError
from backend.llm.structured import StructuredOutputError
from backend.speech.base import SpeechError
from backend.state.manager import ProjectNotFound
from backend.state.models import Depth, SyllabusNode

router = APIRouter(prefix="/api/projects/{project_id}")


class CalibrationIn(BaseModel):
    target_depth: Depth
    baseline: str = ""


class DepthIn(BaseModel):
    depth: Depth


class ResolveMisconceptionIn(BaseModel):
    resolved: bool = True


def curriculum(request: Request) -> CurriculumService:
    return CurriculumService(services(request), USER_ID)


async def _call(coro):
    """Run a service call, translating domain errors into HTTP errors."""
    try:
        return await coro
    except ProjectNotFound as exc:
        raise HTTPException(404, str(exc))
    except InvalidSubmissionError as exc:
        raise HTTPException(422, str(exc))
    except CurriculumError as exc:
        raise HTTPException(409, str(exc))
    except (AssignmentGenerationError, StructuredOutputError) as exc:
        raise HTTPException(502, f"the model returned unusable output: {exc}")
    except (ProviderError, SpeechError) as exc:  # e.g. no GEMINI_API_KEY
        raise HTTPException(503, str(exc))


async def _sync(fn, *args):
    return fn(*args)


@router.post("/syllabus", response_model=list[SyllabusNode])
async def build_syllabus(project_id: str, request: Request):
    return await _call(curriculum(request).build_syllabus(project_id))


@router.put("/calibration")
async def calibrate(project_id: str, body: CalibrationIn, request: Request):
    project = await _call(_sync(curriculum(request).calibrate, project_id, body.target_depth, body.baseline))
    return {"target_depth": project.target_depth, "baseline": project.baseline}


@router.put("/chapters/{chapter_id}/depth")
async def set_depth(project_id: str, chapter_id: str, body: DepthIn, request: Request):
    project = await _call(_sync(curriculum(request).set_depth, project_id, chapter_id, body.depth))
    return project.chapter(chapter_id)


@router.post("/misconceptions/{misconception_id}/resolve")
async def resolve_misconception(project_id: str, misconception_id: str, body: ResolveMisconceptionIn, request: Request):
    project = await _call(_sync(curriculum(request).resolve_misconception, project_id, misconception_id, body.resolved))
    return {
        "misconceptions": [m.model_dump() for m in project.misconceptions],
        "open_misconceptions": len(project.open_misconceptions),
        "readiness": project.readiness_summary().model_dump(),
    }


@router.get("/assignments")
def list_assignments(project_id: str, request: Request):
    try:
        project = services(request).state.get_project(USER_ID, project_id)
    except ProjectNotFound as exc:
        raise HTTPException(404, str(exc))
    return [a.public() for a in project.assignments]


@router.post("/chapters/{chapter_id}/checkpoint", status_code=201)
async def create_checkpoint(project_id: str, chapter_id: str, request: Request):
    return (await _call(curriculum(request).create_checkpoint(project_id, chapter_id))).public()


@router.post("/recap", status_code=201)
async def create_recap(project_id: str, request: Request, slide: int = 0):
    """The recap quiz for the span of slides containing ``slide`` (the existing one if already written)."""
    return (await _call(curriculum(request).create_recap(project_id, slide))).public()


@router.post("/quick-check", status_code=201)
async def create_quick_check(
    project_id: str, request: Request, slide: int, since: int = 0, kind: QuickCheckKind = "mcq", fresh: bool = False
):
    """One question on slides ``since..slide``, for a card in the conversation (the existing one if written)."""
    return (await _call(curriculum(request).create_quick_check(project_id, slide, since, kind, fresh))).public()


@router.post("/exam", status_code=201)
async def create_exam(project_id: str, request: Request, force: Optional[bool] = False):
    return (await _call(curriculum(request).create_exam(project_id, force=bool(force)))).public()


@router.post("/assignments/{assignment_id}/submit")
async def submit(project_id: str, assignment_id: str, body: Submission, request: Request):
    return (await _call(curriculum(request).submit(project_id, assignment_id, body))).public()
