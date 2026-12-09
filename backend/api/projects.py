"""REST routes: health, projects (upload + ingest), slide images.

Handlers are plain ``def`` on purpose: FastAPI runs them in a worker thread,
which suits the blocking work here (SQLite, PDF rendering, LibreOffice).
"""

from __future__ import annotations

import asyncio
import logging
import re
import tempfile
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlmodel import Session

from backend.config import ROLES
from backend.ingestion import IngestionError, LibreOfficeNotFound, convert_pptx_to_pdf, ingest_pdf, merge_pdfs
from backend.ingestion.pdf import deck_key, slide_key
from backend.ingestion.pptx import ConversionError
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, TextPart
from backend.services import Services
from backend.state.manager import ProjectNotFound
from backend.state.models import Citation, Diagram, ProjectState, SyllabusNode
from backend.telemetry import tag

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 200 * 1024 * 1024
USER_ID = "local"  # single-user until auth exists; every table already carries user_id
GENERIC_STEMS = frozenset({
    "slides", "slide", "deck", "presentation", "document", "doc",
    "untitled", "download", "lecture", "notes", "chapter", "file",
})


class ProjectSummary(BaseModel):
    project_id: str
    title: str
    total_slides: int
    last_slide_index: int
    target_depth: Optional[str] = None
    chapters_total: int = 0
    chapters_mastered: int = 0
    open_misconceptions: int = 0
    rolling_summary: str = ""


class SlideInfo(BaseModel):
    index: int
    text: str


class ProjectDetail(ProjectSummary):
    slides: list[SlideInfo]
    syllabus: list[SyllabusNode]
    baseline: str
    exam_unlocked: bool
    notes_markdown: str = ""
    citations: list[Citation] = []
    diagrams: list[Diagram] = []


class RenameProjectRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)


def services(request: Request) -> Services:
    return request.app.state.services


def _slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-")[:40] or "deck"
    return f"{base}-{uuid.uuid4().hex[:6]}"


def _summary_data(p: ProjectState) -> dict:
    return {
        "project_id": p.project_id,
        "title": p.title,
        "total_slides": p.total_slides,
        "last_slide_index": p.last_slide_index,
        "target_depth": p.target_depth,
        "chapters_total": len(p.syllabus),
        "chapters_mastered": sum(1 for c in p.syllabus if c.mastery_status == "mastered"),
        "open_misconceptions": len(p.open_misconceptions),
        "rolling_summary": p.rolling_summary,
    }


def _heuristic_title(slides, filenames: list[str]) -> str:
    if len(filenames) == 1:
        stem = Path(filenames[0]).stem.strip()
        normalized = re.sub(r"[\s_\-]+", "", stem.lower())
        if stem and not normalized.isdigit() and normalized not in GENERIC_STEMS:
            return stem[:80]
    for s in slides[:3]:
        for raw_line in (s.text_content or "").splitlines():
            line = " ".join(raw_line.split()).strip(" -|•·:")
            if 4 <= len(line) <= 64 and any(ch.isalpha() for ch in line):
                return line
    stems = [Path(n).stem.strip() for n in filenames if Path(n).stem.strip()]
    return (" & ".join(stems)[:64] or "Untitled Topic")


async def _llm_suggest_title(svc: Services, slides, filenames: list[str]) -> Optional[str]:
    role = "scribe_fast" if svc.settings.model_for("scribe_fast") else "teacher_fast"
    if not (svc.settings.gemini_api_key and svc.settings.model_for(role)) or svc.settings.provider_for(role) == "mock":
        return None
    snippets = []
    for s in slides[:10]:
        text = " ".join((s.text_content or "").split())[:220]
        if text:
            snippets.append(f"Slide {s.slide_index + 1}: {text}")
    if not snippets:
        return None
    prompt = (
        f"Source filenames: {', '.join(filenames[:6])}\n\n"
        + "\n".join(snippets)
        + "\n\nSuggest a concise 2 to 6 word topic title summarizing these materials. "
          "Return only the title text with no quotes or trailing period."
    )
    tmp = ModelRouter(svc.settings, recorder=svc.router.recorder)
    try:
        resp = await asyncio.wait_for(
            tmp.generate(
                role,
                [CanonicalMessage(role="user", parts=[TextPart(text=prompt)])],
                system="You name study topics accurately and concisely from slide content.",
                purpose="topic.title",
            ),
            timeout=8.0,
        )
        candidate = " ".join((resp.text or "").splitlines()[:1]).strip().strip("\"'`*_.:-")
        if 2 <= len(candidate) <= 80:
            return candidate
    except Exception as exc:
        log.info("auto-naming skipped, using fallback: %s", exc)
    finally:
        await tmp.aclose()
    return None


def _suggest_topic_title(svc: Services, project_id: str, slides, filenames: list[str]) -> str:
    fallback = _heuristic_title(slides, filenames)
    try:
        with tag(project_id=project_id):
            suggested = asyncio.run(_llm_suggest_title(svc, slides, filenames))
            if suggested:
                return suggested
    except Exception as exc:
        log.info("topic title generation fell back: %s", exc)
    return fallback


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
    return [ProjectSummary(**_summary_data(p)) for p in services(request).state.list_projects(USER_ID)]


@router.get("/projects/{project_id}", response_model=ProjectDetail)
def get_project(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides = [SlideInfo(index=s.index, text=s.text) for s in svc.slides.list(USER_ID, project_id)]
    return ProjectDetail(
        **_summary_data(project),
        slides=slides,
        syllabus=project.syllabus,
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
def upload_project(
    request: Request,
    file: Optional[UploadFile] = File(None),
    files: Optional[list[UploadFile]] = File(None),
    title: Optional[str] = Form(None),
):
    svc = services(request)
    uploads = [u for u in ([file] if file else []) + (files or []) if u is not None]
    if not uploads:
        raise HTTPException(422, "upload at least one .pdf or .pptx file")

    filenames: list[str] = []
    pdf_blobs: list[bytes] = []
    total_bytes = 0
    for upload in uploads:
        name = upload.filename or "deck.pdf"
        filenames.append(name)
        chunk = upload.file.read(MAX_UPLOAD_BYTES - total_bytes + 1)
        total_bytes += len(chunk)
        if total_bytes > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "total upload exceeds 200 MB")
        suffix = Path(name).suffix.lower()
        if suffix in (".pptx", ".ppt", ".odp"):
            chunk = _convert_to_pdf(chunk, suffix)
        elif suffix != ".pdf":
            raise HTTPException(415, "upload a .pdf or .pptx file")
        pdf_blobs.append(chunk)

    try:
        merged_pdf = merge_pdfs(pdf_blobs)
    except IngestionError as exc:
        raise HTTPException(422, str(exc))

    custom_title = (title or "").strip() or None
    initial_title = custom_title or Path(filenames[0]).stem or "Untitled Topic"
    project_id = _slug(custom_title or filenames[0])
    svc.state.create_project(project_id, USER_ID, title=initial_title)
    try:
        with Session(svc.engine) as db:
            slides = ingest_pdf(USER_ID, project_id, merged_pdf, svc.storage, db)
            db.commit()
    except IngestionError as exc:
        _cleanup_failed_upload(svc, project_id)
        raise HTTPException(422, str(exc))
    except Exception:
        _cleanup_failed_upload(svc, project_id)
        raise

    if not custom_title:
        suggested = _suggest_topic_title(svc, project_id, slides, filenames)
        if suggested and suggested != initial_title:
            svc.state.update_project(USER_ID, project_id, lambda p: setattr(p, "title", suggested))

    return ProjectSummary(**_summary_data(svc.state.get_project(USER_ID, project_id)))


@router.patch("/projects/{project_id}", response_model=ProjectSummary)
def rename_project(project_id: str, body: RenameProjectRequest, request: Request):
    clean = body.title.strip()
    if not clean:
        raise HTTPException(422, "title cannot be blank")
    svc = services(request)
    try:
        updated, _ = svc.state.update_project(USER_ID, project_id, lambda p: setattr(p, "title", clean))
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    return ProjectSummary(**_summary_data(updated))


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
