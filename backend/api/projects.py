"""REST routes: health, projects (upload + ingest), slide images.

Handlers are plain ``def`` on purpose: FastAPI runs them in a worker thread,
which suits the blocking work here (SQLite, PDF rendering, LibreOffice).
"""

from __future__ import annotations

import re
import tempfile
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel
from sqlmodel import Session

from backend.config import ROLES
from backend.ingestion import IngestionError, LibreOfficeNotFound, convert_pptx_to_pdf, ingest_pdf
from backend.ingestion.pdf import deck_key, slide_key
from backend.ingestion.pptx import ConversionError
from backend.services import Services
from backend.state.manager import ProjectNotFound
from backend.state.models import Citation, Diagram, SyllabusNode

router = APIRouter(prefix="/api")

MAX_UPLOAD_BYTES = 200 * 1024 * 1024
USER_ID = "local"  # single-user until auth exists; every table already carries user_id


class ProjectSummary(BaseModel):
    project_id: str
    title: str
    total_slides: int
    last_slide_index: int


class SlideInfo(BaseModel):
    index: int
    text: str


class ProjectDetail(ProjectSummary):
    slides: list[SlideInfo]
    rolling_summary: str
    open_misconceptions: int
    syllabus: list[SyllabusNode]
    target_depth: Optional[str]
    baseline: str
    exam_unlocked: bool
    notes_markdown: str = ""
    citations: list[Citation] = []
    diagrams: list[Diagram] = []


def services(request: Request) -> Services:
    return request.app.state.services


def _slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-")[:40] or "deck"
    return f"{base}-{uuid.uuid4().hex[:6]}"


@router.get("/health")
def health(request: Request) -> dict:
    s = services(request).settings
    return {
        "ok": True,
        "llm_configured": bool(s.gemini_api_key and s.teacher_fast_model),
        "models": {role: s.model_for(role) for role in ROLES} | {"stt": s.stt_model, "tts": s.tts_model},
        "speech_configured": bool(s.gemini_api_key and s.stt_model and s.tts_model),
    }


@router.get("/projects", response_model=list[ProjectSummary])
def list_projects(request: Request):
    return [ProjectSummary(**p.model_dump()) for p in services(request).state.list_projects(USER_ID)]


@router.get("/projects/{project_id}", response_model=ProjectDetail)
def get_project(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides = [SlideInfo(index=s.index, text=s.text) for s in svc.slides.list(USER_ID, project_id)]
    return ProjectDetail(
        **project.model_dump(include=set(ProjectSummary.model_fields)),
        slides=slides,
        rolling_summary=project.rolling_summary,
        open_misconceptions=len(project.open_misconceptions),
        syllabus=project.syllabus,
        target_depth=project.target_depth,
        baseline=project.baseline,
        exam_unlocked=project.all_chapters_mastered,
        notes_markdown=project.notes_markdown,
        citations=project.citations,
        diagrams=project.diagrams,
    )


@router.get("/projects/{project_id}/usage")
def project_usage(project_id: str, request: Request) -> dict:
    """Cost, tokens and latency per study session (newest first) and in total."""
    svc = services(request)
    try:
        svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    return svc.usage.project_usage(project_id)


@router.post("/projects", response_model=ProjectSummary, status_code=201)
def upload_project(request: Request, file: UploadFile = File(...), title: Optional[str] = Form(None)):
    svc = services(request)
    name = file.filename or "deck.pdf"
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "file is larger than 200 MB")
    suffix = Path(name).suffix.lower()
    if suffix in (".pptx", ".ppt", ".odp"):
        data = _convert_to_pdf(data, suffix)
    elif suffix != ".pdf":
        raise HTTPException(415, "upload a .pdf or .pptx file")

    project_id = _slug(name)
    svc.state.create_project(project_id, USER_ID, title=title or Path(name).stem)
    try:
        with Session(svc.engine) as db:
            ingest_pdf(USER_ID, project_id, data, svc.storage, db)
            db.commit()
    except IngestionError as exc:
        _cleanup_failed_upload(svc, project_id)
        raise HTTPException(422, str(exc))
    except Exception:
        _cleanup_failed_upload(svc, project_id)
        raise
    return ProjectSummary(**svc.state.get_project(USER_ID, project_id).model_dump())


def _cleanup_failed_upload(svc: Services, project_id: str) -> None:
    try:
        svc.storage.delete(deck_key(USER_ID, project_id))
        idx = 0
        while svc.storage.exists(slide_key(USER_ID, project_id, idx)):
            svc.storage.delete(slide_key(USER_ID, project_id, idx))
            idx += 1
    except Exception:
        pass
    try:
        svc.state.delete_project(USER_ID, project_id)
    except ProjectNotFound:
        pass


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides = svc.slides.list(USER_ID, project_id)
    svc.state.delete_project(USER_ID, project_id)
    for slide in slides:
        svc.storage.delete(slide.image_key)
    if project.deck_asset_key:
        svc.storage.delete(project.deck_asset_key)
    for assignment in project.assignments:
        for answer in assignment.answers.values():
            if answer.image_key:
                svc.storage.delete(answer.image_key)


def _convert_to_pdf(data: bytes, suffix: str) -> bytes:
    with tempfile.TemporaryDirectory(prefix="upload_") as tmp:
        source = Path(tmp) / f"deck{suffix}"
        source.write_bytes(data)
        try:
            return convert_pptx_to_pdf(source, Path(tmp) / "out").read_bytes()
        except LibreOfficeNotFound as exc:
            raise HTTPException(501, str(exc))
        except ConversionError as exc:
            raise HTTPException(422, str(exc))


@router.get("/projects/{project_id}/slides/{index}.png")
def slide_png(project_id: str, index: int, request: Request):
    svc = services(request)
    slide = svc.slides.get(USER_ID, project_id, index)
    if slide is None:
        raise HTTPException(404, "no such slide")
    return Response(svc.slides.png(slide), media_type="image/png", headers={"Cache-Control": "max-age=3600"})
