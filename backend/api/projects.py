"""REST routes: health, projects (upload + ingest), slide images.

Handlers are plain ``def`` on purpose: FastAPI runs them in a worker thread,
which suits the blocking work here (SQLite, PDF rendering, LibreOffice).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlmodel import Session

from backend.config import ROLES
from backend.curriculum.progress import set_notes_mode, set_slide_notes
from backend.curriculum.review import cards_from_plan
from backend.authoring.design import page_html
from backend.authoring.export import (
    _clip_footer_title,
    extract_slide_svg,
    notes_key,
    safe_download_filename,
    sync_local_notes,
)
from backend.authoring.offline import PlayerMissing, lecture_data, lecture_page
from backend.authoring.persist import (
    begin_deck, delete_quality_rows, extra_key, finish_deck, html_key, load_plan, plan_key, save_built_slide, spec_key,
)
from backend.authoring.pipeline import Progress, brief_from_plan, build_deck, chapters_from_plan
from backend.authoring.plan import LectureLength, LecturePlan
from backend.authoring.plan_prompts import request_with_student
from backend.knowledge.graph import record
from backend.knowledge.service import link_pending, read_map
from backend.authoring.render import RendererUnavailable
from backend.authoring.tracker import contiguous_prefix
from backend.ingestion import IngestionError, LibreOfficeNotFound, convert_pptx_to_pdf, ingest_pdf, merge_pdfs
from backend.ingestion.pdf import deck_key, slide_key
from backend.ingestion.pptx import ConversionError
from backend.library.folders import FolderNotFound
from backend.llm.providers.base import ProviderError
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, TextPart
from backend.llm.structured import StructuredOutputError
from backend.services import Services
from backend.skills.service import SkillService
from backend.state.manager import ProjectNotFound
from backend.state.models import (
    Citation, CourseBrief, Depth, Diagram, Misconception, NotesMode, ProjectState, ReadinessSummary, SyllabusNode,
)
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
    mastery_score: int = 0
    readiness_score: int = 0
    rolling_summary: str = ""
    touched_at: Optional[str] = None  # when anything in it last changed
    # While a deck is still being drawn: how many of its slides are ready, out of how many (else None).
    building_ready: Optional[int] = None
    building_total: Optional[int] = None


class SlideInfo(BaseModel):
    index: int
    text: str
    has_html: bool = False
    has_svg: bool = False
    live: bool = False  # it can be drawn in the lesson from its spec, not only shown as a picture


class ExtraSlideInfo(BaseModel):
    """An extra slide as the browser may see it: no teaching notes, no storage keys."""

    extra_id: str
    after_index: int
    request: str = ""
    title: str = ""
    role: str = ""
    created_at: str = ""


class SkillRef(BaseModel):
    """The skill of a tree that a lecture is made for."""

    tree_id: str
    skill_id: str
    name: str = ""
    goal: str = ""


class ProjectDetail(ProjectSummary):
    slides: list[SlideInfo]
    syllabus: list[SyllabusNode]
    brief: Optional[CourseBrief] = None
    misconceptions: list[Misconception] = []
    readiness: ReadinessSummary
    baseline: str
    exam_unlocked: bool
    notes_markdown: str = ""
    slide_notes: dict[str, list[str]] = {}
    notes_mode: NotesMode = "auto"
    citations: list[Citation] = []
    diagrams: list[Diagram] = []
    has_pdf: bool = False
    pending_slides: list[int] = []  # indices below total_slides that have no slide saved yet
    building: Optional[dict] = None  # {generation_id, ready_slides, total, stage} while a deck is being drawn
    build_error: Optional[str] = None  # why slides are missing, once the build has failed
    extra_slides: list[ExtraSlideInfo] = []
    skill: Optional[SkillRef] = None


class RenameProjectRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)


class GenerateProjectRequest(BaseModel):
    prompt: str = Field(default="", max_length=4000)
    notes: str = Field(default="", max_length=60_000)
    title: Optional[str] = Field(default=None, max_length=120)
    depth: Depth = "intuition"
    length: LectureLength = "medium"  # short 5-10 slides, medium 10-20, long 20-30
    student: str = Field(default="", max_length=4000)  # what the opening conversation learned (api/intake.py)
    skill: Optional[SkillRef] = None  # build it for this skill of a tree, which then says what it is about
    folder_id: Optional[str] = None  # where to keep it; a skill's lecture goes where its tree is


class GenerationStarted(BaseModel):
    generation_id: str


class GenerationStatus(BaseModel):
    generation_id: str
    kind: str = "deck"
    stage: str
    done: int
    total: int
    message: str
    project_id: Optional[str] = None
    error: Optional[str] = None
    elapsed_s: float
    ready: bool = False  # the project can be opened: its first slides are saved
    ready_slides: int = 0


class SlideNotesUpdate(BaseModel):
    bullets: list[str] = Field(default_factory=list)


class NotesSettingsUpdate(BaseModel):
    notes_mode: NotesMode


def services(request: Request) -> Services:
    return request.app.state.services


def _slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-")[:40] or "deck"
    return f"{base}-{uuid.uuid4().hex[:6]}"


def _summary_data(p: ProjectState) -> dict:
    readiness = p.readiness_summary()
    if p.syllabus:
        ch_scores = [
            c.mastery_score or (100 if c.mastery_status == "mastered" else (55 if c.mastery_status == "in_progress" else 0))
            for c in p.syllabus
        ]
        mastery_score = round(sum(ch_scores) / len(ch_scores))
    else:
        mastery_score = 0
    return {
        "project_id": p.project_id,
        "title": p.title,
        "total_slides": p.total_slides,
        "last_slide_index": p.last_slide_index,
        "target_depth": p.target_depth,
        "chapters_total": len(p.syllabus),
        "chapters_mastered": sum(1 for c in p.syllabus if c.mastery_status == "mastered"),
        "open_misconceptions": len(p.open_misconceptions),
        "mastery_score": mastery_score,
        "readiness_score": readiness.readiness_score,
        "rolling_summary": p.rolling_summary,
        "touched_at": p.touched_at,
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
    stems = [s for s in (Path(n).stem.strip() for n in filenames) if s and not re.sub(r"[\s_\-]+", "", s).isdigit()]
    return (" & ".join(stems)[:64] or "Untitled deck")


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
        "model_profile": s.profile,  # free | cheap | expensive
        "free_tier": s.free_tier,
    }


def _building_info(svc: Services, project_id: str) -> Optional[dict]:
    gen = svc.generations.active_for(project_id)
    if gen is None:
        return None
    return {"generation_id": gen.generation_id, "ready_slides": gen.ready_slides, "total": gen.total, "stage": gen.stage}


@router.get("/projects", response_model=list[ProjectSummary])
def list_projects(request: Request):
    """The one worked on last comes first."""
    svc = services(request)
    rows = []
    for p in sorted(svc.state.list_projects(USER_ID), key=lambda p: p.touched_at or "", reverse=True):
        building = _building_info(svc, p.project_id)
        rows.append(ProjectSummary(**_summary_data(p), building_ready=building["ready_slides"] if building else None,
                                   building_total=building["total"] if building else None))
    return rows


@router.get("/projects/{project_id}", response_model=ProjectDetail)
def get_project(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides: list[SlideInfo] = []
    for s in svc.slides.list(USER_ID, project_id):
        hkey = html_key(USER_ID, project_id, s.index)
        has_html = svc.storage.exists(hkey)
        has_svg = False
        if has_html:
            try:
                raw_html = svc.storage.load_bytes(hkey).decode("utf-8", errors="replace")
                has_svg = extract_slide_svg(raw_html) is not None
            except Exception:
                has_svg = False
        slides.append(SlideInfo(index=s.index, text=s.text, has_html=has_html, has_svg=has_svg,
                                live=svc.storage.exists(spec_key(USER_ID, project_id, s.index))))
    has_pdf = bool(project.deck_asset_key and svc.storage.exists(project.deck_asset_key))
    saved = {si.index for si in slides}
    pending = [i for i in range(project.total_slides) if i not in saved]
    failed = svc.generations.failed_for(project_id)
    building = _building_info(svc, project_id)
    return ProjectDetail(
        **_summary_data(project),
        building_ready=building["ready_slides"] if building else None,
        building_total=building["total"] if building else None,
        pending_slides=pending,
        building=building,
        build_error=failed.error if (failed and pending and building is None) else None,
        slides=slides,
        syllabus=project.syllabus,
        brief=project.brief,
        misconceptions=project.misconceptions,
        readiness=project.readiness_summary(),
        baseline=project.baseline,
        exam_unlocked=project.all_chapters_mastered,
        notes_markdown=project.notes_markdown,
        slide_notes=project.slide_notes,
        notes_mode=project.notes_mode,
        citations=project.citations,
        diagrams=project.diagrams,
        has_pdf=has_pdf,
        # the browser sees the public fields only: model_validate ignores the rest (keys, teaching notes, text)
        extra_slides=[ExtraSlideInfo.model_validate(e.model_dump()) for e in project.extra_slides],
        skill=_skill_of(svc, project_id),
    )


def _skill_of(svc: Services, project_id: str) -> Optional[SkillRef]:
    home = SkillService(svc, USER_ID).home_of(project_id)
    return SkillRef(tree_id=home[0].tree_id, skill_id=home[1].id, name=home[1].name, goal=home[0].title) if home else None


@router.get("/projects/{project_id}/usage")
def project_usage(project_id: str, request: Request) -> dict:
    """Cost, tokens and latency per study session (newest first) and in total."""
    svc = services(request)
    try:
        svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    return svc.usage.project_usage(project_id)


GENERATION_ROLES = ("deep_grader", "author", "qa_vision")  # plan, write, review


def llm_problem(svc: Services) -> Optional[str]:
    """Why deck generation can't call the models, or None when it can."""
    for role in GENERATION_ROLES:
        if not svc.settings.model_for(role):
            return f"Generating slides needs {role.upper()}_MODEL in .env."
        provider = svc.settings.provider_for(role)
        if provider == "none":
            return f"Generating slides is disabled while {role} provider is 'none'."
        if provider != "mock" and not svc.settings.gemini_api_key:
            return "Generating slides needs GEMINI_API_KEY in .env."
    return None


@router.post("/projects/generate", response_model=GenerationStarted, status_code=202)
async def generate_project(body: GenerateProjectRequest, request: Request):
    """Start building a lecture deck in the background; poll GET /api/generations/{id}.

    The professor's plan (why, assumed knowledge, objectives, chapters) comes
    first. The project is created right after that, and each slide is saved as
    soon as it is written, rendered in a real browser, checked and repaired. The
    status turns ``ready`` once the first slides are saved, so the lecture can
    open while the rest are still being drawn. This returns 202 at once.
    """
    svc = services(request)
    if body.skill:
        try:
            title, topic, student = SkillService(svc, USER_ID).lecture_for(body.skill.tree_id, body.skill.skill_id)
        except KeyError:
            raise HTTPException(404, "That skill isn't in the tree any more.")
        body = body.model_copy(update={"title": title, "prompt": topic, "student": student})
    prompt, notes = body.prompt.strip(), body.notes.strip()
    if not prompt and not notes:
        raise HTTPException(422, "Give a topic, or paste notes, to build a lecture from.")
    problem = llm_problem(svc)
    if problem:
        raise HTTPException(503, problem)
    try:
        renderer = svc.slide_renderer()
    except RendererUnavailable as exc:
        raise HTTPException(503, str(exc))

    gen = svc.generations.start()
    seed = (body.title or "").strip() or (prompt or notes).splitlines()[0][:60] or "lecture"
    project_id = _slug(seed)
    generation_id = gen.generation_id

    async def run() -> None:
        saved: set[int] = set()  # slides whose rows are actually stored
        writes: set[asyncio.Task] = set()  # database writes in flight; awaited before any cleanup
        lock = asyncio.Lock()  # one SQLite writer at a time: slides finish in any order
        state = {"project": False, "total": 0}

        async def tracked(coro) -> None:
            # A write is its own task, shielded from the slide task that asked for it: if the build is
            # cancelled, the write still lands and its bookkeeping still happens, so cleanup sees the truth.
            task = asyncio.ensure_future(coro)
            writes.add(task)
            await asyncio.shield(task)

        async def locked(fn, *args) -> None:
            async with lock:
                await asyncio.to_thread(fn, *args)

        async def on_plan(plan) -> None:
            state["total"] = len(plan.slides)

            async def create() -> None:
                await locked(_open_generated, svc, project_id, plan, body, notes)
                state["project"] = True
                svc.generations.open_project(generation_id, project_id)

            await tracked(create())

        async def on_slide(plan, slide) -> None:
            async def save() -> None:
                await locked(_save_generated_slide, svc, project_id, plan, slide, generation_id)
                saved.add(slide.index)
                svc.generations.slide_ready(generation_id, contiguous_prefix(saved), state["total"])

            await tracked(save())

        try:
            with tag(project_id=project_id):
                async with renderer as r:
                    deck = await build_deck(
                        svc.router, r, prompt=request_with_student(prompt, body.student, record(read_map(svc, USER_ID))), notes=notes, depth=body.depth, length=body.length,
                        parallel=svc.settings.deck_parallel,
                        progress=lambda p: svc.generations.progress(generation_id, p),
                        on_plan=on_plan, on_slide=on_slide,
                    )
            svc.generations.progress(generation_id, Progress("saving", len(deck.slides), len(deck.slides), "Saving"))
            await asyncio.to_thread(_finish_generated, svc, project_id, deck.plan)
            svc.generations.finish(generation_id, project_id)
            await link_pending(svc, USER_ID)  # the new topic takes its place on the knowledge map
        except Exception as exc:  # reported to the UI through the generation status
            log.exception("deck generation %s failed", generation_id)
            await asyncio.gather(*writes, return_exceptions=True)
            total = state["total"]
            if not state["project"]:
                svc.generations.fail(generation_id, _generation_error(exc))
            elif not saved:
                await asyncio.to_thread(_cleanup_failed_upload, svc, project_id)
                svc.generations.fail(generation_id, _generation_error(exc), project_gone=True)
            else:
                await asyncio.to_thread(_keep_partial_deck, svc, project_id)
                complete = len(saved) >= total
                svc.generations.fail(
                    generation_id, _generation_error(exc) if complete else _partial_error(len(saved), total, exc))

    svc.generations.run(run())
    return GenerationStarted(generation_id=generation_id)


def _generation_error(exc: Exception) -> str:
    if isinstance(exc, StructuredOutputError):
        return f"The model returned an unusable lecture plan: {exc}"
    if isinstance(exc, (ProviderError, RendererUnavailable)):
        return str(exc)
    return f"Generation failed: {exc}"


def _partial_error(built: int, total: int, exc: Exception) -> str:
    """The failure message when some slides were saved: the lecture stays, and Redo fills the gaps."""
    return (f"{built} of {total} slides were built; open the lecture and use Redo slide for the rest. "
            f"({_generation_error(exc)})")


def _open_generated(svc: Services, project_id: str, plan, body: GenerateProjectRequest, notes: str) -> None:
    """Create the project from the plan: title, brief, syllabus, depth and notes, and the plan file for redos."""
    title = ((body.title or "").strip() or plan.title)[:80]
    try:
        svc.state.create_project(project_id, USER_ID, title=title, total_slides=len(plan.slides))
        begin_deck(USER_ID, project_id, plan, svc.storage)

        def apply(p: ProjectState) -> None:
            p.title = title
            p.target_depth = body.depth
            p.baseline = body.student.strip()
            p.brief = brief_from_plan(plan)
            p.syllabus = chapters_from_plan(plan, body.depth)
            if notes:
                p.notes_markdown = notes[:8000]

        svc.state.update_project(USER_ID, project_id, apply)
        if body.skill:
            SkillService(svc, USER_ID).attach(body.skill.tree_id, body.skill.skill_id, project_id)
        file_away(svc, project_id, svc.folders.of(USER_ID, body.skill.tree_id) if body.skill else body.folder_id)
    except Exception:
        _cleanup_failed_upload(svc, project_id)
        raise


def file_away(svc: Services, item_id: str, folder_id: Optional[str]) -> None:
    """Put something new in the folder it was started from. The folder may be gone by now; that never costs the lecture."""
    if folder_id:
        try:
            svc.folders.move(USER_ID, [item_id], folder_id)
        except FolderNotFound:
            log.info("folder %s is gone; %s stays loose", folder_id, item_id)


def _save_generated_slide(svc: Services, project_id: str, plan, slide, generation_id: str) -> None:
    with Session(svc.engine) as db:
        save_built_slide(USER_ID, project_id, plan, slide, svc.storage, db, generation_id=generation_id)
        db.commit()


def _finish_generated(svc: Services, project_id: str, plan: Optional[LecturePlan]) -> None:
    """The deck PDF from every saved slide, the speaker notes file and the review cards. Runs once the
    build is over, whether or not every slide made it."""
    with Session(svc.engine) as db:
        finish_deck(USER_ID, project_id, svc.storage, db)
        db.commit()
    updated = svc.state.get_project(USER_ID, project_id)
    sync_local_notes(updated, svc.storage, svc.slides.list(USER_ID, project_id))
    if plan is not None:
        _add_plan_cards(svc, project_id, plan, updated.syllabus)


def _keep_partial_deck(svc: Services, project_id: str) -> None:
    """Some slides were saved before the build failed: keep them, and assemble what exists from the saved plan."""
    try:
        _finish_generated(svc, project_id, load_plan(svc.storage, USER_ID, project_id))
    except Exception:
        log.exception("partial deck %s could not be assembled; its saved slides are kept", project_id)


def _add_plan_cards(svc: Services, project_id: str, plan, syllabus) -> None:
    """Review cards from the slide check questions. A card that cannot be made never fails the deck."""
    try:
        svc.reviews.add_cards(USER_ID, cards_from_plan(project_id, plan, syllabus), datetime.now(timezone.utc))
    except Exception:
        log.exception("review cards for project %s were not created", project_id)


@router.get("/generations/{generation_id}", response_model=GenerationStatus)
def generation_status(generation_id: str, request: Request):
    gen = services(request).generations.get(generation_id)
    if gen is None:
        raise HTTPException(404, f"no generation {generation_id!r} (the server may have restarted)")
    return GenerationStatus(**gen.public())


@router.post("/projects", response_model=ProjectSummary, status_code=201)
def upload_project(
    request: Request,
    file: Optional[UploadFile] = File(None),
    files: Optional[list[UploadFile]] = File(None),
    title: Optional[str] = Form(None),
    folder_id: Optional[str] = Form(None),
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
    initial_title = custom_title or Path(filenames[0]).stem or "Untitled deck"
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

    file_away(svc, project_id, folder_id)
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
        svc.storage.delete(notes_key(USER_ID, project_id))
        svc.storage.delete(plan_key(USER_ID, project_id))
        idx = 0
        while svc.storage.exists(slide_key(USER_ID, project_id, idx)):
            svc.storage.delete(slide_key(USER_ID, project_id, idx))
            svc.storage.delete(html_key(USER_ID, project_id, idx))
            svc.storage.delete(spec_key(USER_ID, project_id, idx))
            idx += 1
    except Exception:
        pass
    try:
        with Session(svc.engine) as db:
            delete_quality_rows(db, USER_ID, project_id)
            db.commit()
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
        svc.storage.delete(html_key(USER_ID, project_id, slide.index))  # generated decks only
        svc.storage.delete(spec_key(USER_ID, project_id, slide.index))
    for extra in project.extra_slides:
        svc.storage.delete(extra.image_key)
        svc.storage.delete(extra.html_key)
        svc.storage.delete(extra_key(USER_ID, project_id, extra.extra_id, "json"))
    if project.deck_asset_key:
        svc.storage.delete(project.deck_asset_key)
    svc.storage.delete(notes_key(USER_ID, project_id))
    svc.storage.delete(plan_key(USER_ID, project_id))
    with Session(svc.engine) as db:
        delete_quality_rows(db, USER_ID, project_id)
        db.commit()
    for assignment in project.assignments:
        for answer in assignment.answers.values():
            if answer.image_key:
                svc.storage.delete(answer.image_key)
    svc.reviews.delete_project(USER_ID, project_id)
    svc.knowledge.forget(USER_ID, project_id)
    svc.folders.forget(USER_ID, project_id)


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


@router.put("/projects/{project_id}/slides/{slide_index}/notes")
def save_slide_notes(project_id: str, slide_index: int, body: SlideNotesUpdate, request: Request):
    if slide_index < 0:
        raise HTTPException(422, "slide_index must be >= 0")
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    if project.total_slides and slide_index >= project.total_slides:
        raise HTTPException(404, f"slide {slide_index} is out of range")
    updated, cleaned = svc.state.update_project(
        USER_ID, project_id, lambda p: set_slide_notes(p, slide_index, body.bullets)
    )
    sync_local_notes(updated, svc.storage, svc.slides.list(USER_ID, project_id))
    return {"slide_index": slide_index, "bullets": cleaned, "slide_notes": updated.slide_notes}


@router.put("/projects/{project_id}/notes/settings")
def update_notes_settings(project_id: str, body: NotesSettingsUpdate, request: Request):
    svc = services(request)
    try:
        updated, mode = svc.state.update_project(USER_ID, project_id, lambda p: set_notes_mode(p, body.notes_mode))
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    return {"notes_mode": mode, "slide_notes": updated.slide_notes}


@router.get("/projects/{project_id}/slides/{index}.png")
def slide_png(project_id: str, index: int, request: Request, download: bool = False):
    svc = services(request)
    slide = svc.slides.get(USER_ID, project_id, index)
    if slide is None:
        raise HTTPException(404, "no such slide")
    headers = {"Cache-Control": "max-age=3600"}
    if download:
        project = svc.state.get_project(USER_ID, project_id)
        fname = safe_download_filename(project.title, project_id, f"-slide-{index + 1}.png")
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return Response(svc.slides.png(slide), media_type="image/png", headers=headers)


@router.get("/projects/{project_id}/slides/{index}.json")
def slide_spec(project_id: str, index: int, request: Request):
    """What the live slide is drawn from. 404 for uploads and older lectures, which are shown as pictures."""
    svc = services(request)
    key = spec_key(USER_ID, project_id, index)
    if not svc.storage.exists(key):
        raise HTTPException(404, "this slide is a picture")
    return Response(svc.storage.load_bytes(key), media_type="application/json", headers={"Cache-Control": "max-age=3600"})


@router.get("/projects/{project_id}/slides/{index}.html")
def slide_html(project_id: str, index: int, request: Request, download: bool = False):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    hkey = html_key(USER_ID, project_id, index)
    if not svc.storage.exists(hkey):
        raise HTTPException(404, "no authored HTML for this slide")
    fragment = svc.storage.load_bytes(hkey).decode("utf-8", errors="replace")
    chapter = project.chapter_for_slide(index)
    doc = page_html(
        fragment,
        deck_title=_clip_footer_title(project.title or project_id),
        chapter=chapter.title if chapter else "",
        index=index,
        total=max(project.total_slides, index + 1),
    )
    headers = {
        "Cache-Control": "max-age=3600",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
    }
    if download:
        fname = safe_download_filename(project.title, project_id, f"-slide-{index + 1}.html")
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return Response(doc, media_type="text/html; charset=utf-8", headers=headers)


@router.get("/projects/{project_id}/slides/{index}.svg")
def slide_svg(project_id: str, index: int, request: Request, download: bool = False):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    hkey = html_key(USER_ID, project_id, index)
    if not svc.storage.exists(hkey):
        raise HTTPException(404, "no authored HTML for this slide")
    fragment = svc.storage.load_bytes(hkey).decode("utf-8", errors="replace")
    svg = extract_slide_svg(fragment)
    if svg is None:
        raise HTTPException(404, "this slide has no inline SVG diagram")
    headers = {
        "Cache-Control": "max-age=3600",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src data:",
    }
    if download:
        fname = safe_download_filename(project.title, project_id, f"-slide-{index + 1}.svg")
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return Response(svg, media_type="image/svg+xml", headers=headers)


@router.get("/projects/{project_id}/export/deck.pdf")
def export_deck_pdf(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    if not project.deck_asset_key or not svc.storage.exists(project.deck_asset_key):
        raise HTTPException(404, "no PDF deck stored for this project")
    fname = safe_download_filename(project.title, project_id, ".pdf")
    return Response(
        svc.storage.load_bytes(project.deck_asset_key),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/projects/{project_id}/export/lesson.html")
def export_lesson(project_id: str, request: Request):
    """The lecture as one file that works without a network."""
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides = svc.slides.list(USER_ID, project_id)
    if not slides:
        raise HTTPException(404, "There are no slides yet.")

    def spec_of(index: int) -> Optional[dict]:
        key = spec_key(USER_ID, project_id, index)
        return json.loads(svc.storage.load_bytes(key)) if svc.storage.exists(key) else None

    try:
        page = lecture_page(lecture_data(project, slides, load_plan(svc.storage, USER_ID, project_id), spec_of, svc.slides.png))
    except PlayerMissing as exc:
        raise HTTPException(503, str(exc))
    fname = safe_download_filename(project.title, project_id, ".html")
    return Response(page, media_type="text/html; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@router.get("/projects/{project_id}/export/notes.md")
def export_notes_markdown(project_id: str, request: Request):
    svc = services(request)
    try:
        project = svc.state.get_project(USER_ID, project_id)
    except ProjectNotFound:
        raise HTTPException(404, f"no project {project_id!r}")
    slides = svc.slides.list(USER_ID, project_id)
    md = sync_local_notes(project, svc.storage, slides)
    fname = safe_download_filename(project.title, project_id, "-notes.md")
    return Response(
        md,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
