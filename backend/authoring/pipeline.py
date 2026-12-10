"""Build a lecture deck end to end, and save it as a project.

  plan_lecture     the professor's plan: why, prerequisites, objectives, chapters, slide plan
  author_slide     each slide written for its own content (HTML + SVG + MathML), in parallel
  render           real browser: PNG + layout audit (overflow, overlaps, small text, sparse canvas)
  review_slide     a vision model reviews the rendered slide like a designer would
  repair_slide     one revision with every measured and reviewed problem (and the image)
  save_deck        PNGs, a PDF of the deck, slide text + teaching notes, brief and syllabus

``build_deck`` reports progress through a callback so the API can show it.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import io
import logging
from dataclasses import dataclass, field
from typing import Callable, Optional

from PIL import Image
from sqlmodel import Session, select

from backend.authoring.author import author_slide, repair_slide, review_slide
from backend.authoring.design import page_html, sanitize_fragment
from backend.authoring.plan import LectureLength, LecturePlan, plan_lecture
from backend.authoring.render import Anchor, RendererUnavailable, SlideRenderer
from backend.curriculum.progress import sync_chapter_concepts
from backend.db.models import ProjectRecord, SlideRecord
from backend.ingestion.pdf import deck_key, slide_key
from backend.llm.router import ModelRouter
from backend.state.models import CourseBrief, Depth, Prerequisite, SyllabusNode
from backend.storage.base import StorageBackend

log = logging.getLogger(__name__)

AUTHOR_PARALLEL = 5
MAX_FOOTER_TITLE = 48


@dataclass
class Progress:
    stage: str  # planning | writing | saving | done | failed
    done: int = 0
    total: int = 0
    message: str = ""


ProgressFn = Callable[[Progress], None]


@dataclass
class BuiltSlide:
    index: int
    html: str
    png: bytes
    text: str
    anchors: list[Anchor] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)  # what was found before the final version
    repaired: bool = False


@dataclass
class BuiltDeck:
    plan: LecturePlan
    slides: list[BuiltSlide]


def footer_title(plan: LecturePlan) -> str:
    title = (plan.short_title or plan.title).strip()
    if len(title) <= MAX_FOOTER_TITLE:
        return title
    cut = title[:MAX_FOOTER_TITLE].rsplit(" ", 1)[0].rstrip(",:;-")
    return cut + "…"


def slide_page(plan: LecturePlan, index: int, fragment: str) -> str:
    chapter = plan.chapter_of(plan.slides[index])
    return page_html(fragment, deck_title=footer_title(plan), chapter=chapter.title if chapter else "",
                     index=index, total=len(plan.slides))


def _fallback_slide_html(plan: LecturePlan, index: int) -> str:
    """Clean, legible HTML card generated from the planned slide if authoring/rendering fails."""
    planned = plan.slides[index]
    chapter = plan.chapter_of(planned)
    eyebrow = f"{chapter.title} · {planned.role.replace('_', ' ')}" if chapter else planned.role.replace("_", " ")
    bullets = "".join(
        f"<li style=\"margin-bottom:14px;\">{html_lib.escape(item)}</li>"
        for item in planned.content[:6]
        if item.strip()
    )
    key_msg = (
        f"<p data-anchor=\"key message\" style=\"font-size:24px;color:var(--accent);font-weight:600;margin-top:16px;\">"
        f"{html_lib.escape(planned.key_message)}</p>"
        if planned.key_message.strip()
        else ""
    )
    misc = (
        f"<aside data-anchor=\"pitfall\" style=\"margin-top:auto;padding:18px 22px;border-radius:12px;"
        f"background:var(--amber-soft);border-left:4px solid var(--amber);font-size:21px;\">"
        f"<strong>Watch out:</strong> {html_lib.escape(planned.misconception)}</aside>"
        if planned.misconception.strip()
        else ""
    )
    return sanitize_fragment(
        "<div style=\"width:1600px;height:856px;padding:56px 72px;display:flex;flex-direction:column;gap:20px;\">"
        f"<div style=\"font-size:18px;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted);\">"
        f"{html_lib.escape(eyebrow)}</div>"
        f"<h1 data-anchor=\"headline\">{html_lib.escape(planned.headline)}</h1>"
        f"{key_msg}"
        f"<ul data-anchor=\"key points\" style=\"font-size:26px;line-height:1.45;max-width:1360px;\">{bullets}</ul>"
        f"{misc}"
        "</div>"
    )


async def build_deck(
    router: ModelRouter,
    renderer: SlideRenderer,
    *,
    prompt: str,
    notes: str = "",
    depth: Depth = "intuition",
    length: LectureLength = "medium",
    progress: Optional[ProgressFn] = None,
) -> BuiltDeck:
    report = progress or (lambda _p: None)
    report(Progress("planning", 0, 1, "Designing the lecture: why it matters, what you need to know, objectives"))
    plan = await plan_lecture(router, prompt=prompt, notes=notes, depth=depth, length=length)
    total = len(plan.slides)
    report(Progress("writing", 0, total, f"Writing {total} slides"))
    slots = asyncio.Semaphore(AUTHOR_PARALLEL)
    finished = 0

    async def build(index: int) -> BuiltSlide:
        nonlocal finished
        async with slots:
            slide = await _build_slide(router, renderer, plan, index)
        finished += 1
        report(Progress("writing", finished, total, f"{finished} of {total} slides written and checked"))
        return slide

    slides = await asyncio.gather(*(build(i) for i in range(total)))
    return BuiltDeck(plan=plan, slides=list(slides))


async def _build_slide(router: ModelRouter, renderer: SlideRenderer, plan: LecturePlan, index: int) -> BuiltSlide:
    html = ""
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            html = sanitize_fragment(await author_slide(router, plan, index))
            break
        except Exception as exc:
            last_exc = exc
            log.warning("slide %d author attempt %d failed: %s", index + 1, attempt + 1, exc)
    else:
        fallback = _fallback_slide_html(plan, index)
        rendered = await renderer.render(slide_page(plan, index, fallback))
        return BuiltSlide(index, fallback, rendered.png, rendered.text, rendered.anchors,
                          problems=[f"author failed: {last_exc}"])

    try:
        first = await renderer.render(slide_page(plan, index, html))
    except RendererUnavailable:
        raise
    except Exception as exc:
        log.warning("slide %d initial render failed (%s); rendering fallback card", index + 1, exc)
        fallback = _fallback_slide_html(plan, index)
        rendered = await renderer.render(slide_page(plan, index, fallback))
        return BuiltSlide(index, fallback, rendered.png, rendered.text, rendered.anchors,
                          problems=[f"render failed: {exc}"])

    problems = list(first.issues)
    fix = ""
    try:
        review = await review_slide(router, plan, index, first.png)
        if not review.passed:
            problems += review.problems
            fix = review.fix
    except Exception as exc:  # the review is a second opinion; the measured audit still applies
        log.warning("slide %d review failed: %s", index + 1, exc)
    if not problems:
        return BuiltSlide(index, html, first.png, first.text, first.anchors)
    notes = problems + ([f"Suggested fix: {fix}"] if fix else [])
    try:
        fixed = sanitize_fragment(await repair_slide(router, plan, index, html, notes, first.png))
        second = await renderer.render(slide_page(plan, index, fixed))
    except Exception as exc:
        log.warning("slide %d repair failed: %s", index + 1, exc)
        return BuiltSlide(index, html, first.png, first.text, first.anchors, problems)
    if len(second.issues) > len(first.issues):  # the measured layout got worse: keep the first version
        return BuiltSlide(index, html, first.png, first.text, first.anchors, problems)
    return BuiltSlide(index, fixed, second.png, second.text, second.anchors, problems, repaired=True)


# what the tutor and the course view get out of the plan


def teaching_notes(plan: LecturePlan, slide: BuiltSlide) -> str:
    planned = plan.slides[slide.index]
    lines = [f"Role: {planned.role.replace('_', ' ')}.", f"Claim: {planned.headline}"]
    if planned.key_message:
        lines.append(f"Key message: {planned.key_message}")
    if planned.talk_track:
        lines.append("Say (not on the slide): " + " | ".join(planned.talk_track))
    if planned.check_question:
        lines.append(f"Check question: {planned.check_question} (expected: {planned.check_answer})")
    if planned.misconception:
        lines.append(f"Watch for the misconception: {planned.misconception}")
    if slide.anchors:
        lines.append("Point at (annotate_slide x,y,x2,y2 corners): " + "; ".join(
            f"{a.label} [{a.box[0]},{a.box[1]},{a.box[2]},{a.box[3]}]" for a in slide.anchors[:8]))
    return "\n".join(lines)


def brief_from_plan(plan: LecturePlan) -> CourseBrief:
    return CourseBrief(
        audience=plan.audience, big_idea=plan.big_idea, why=plan.why, hook=plan.hook, objectives=plan.objectives,
        prerequisites=[Prerequisite(**p.model_dump()) for p in plan.prerequisites],
    )


def chapters_from_plan(plan: LecturePlan, depth: Depth) -> list[SyllabusNode]:
    """Contiguous chapters from the slides' chapter numbers, carrying the plan's why/objectives/prereqs."""
    nodes: list[SyllabusNode] = []
    start = 0
    for index in range(1, len(plan.slides) + 1):
        ends_here = index == len(plan.slides) or plan.slides[index].chapter != plan.slides[start].chapter
        if not ends_here:
            continue
        chapter = plan.chapter_of(plan.slides[start])
        title = chapter.title if chapter else plan.title
        node = SyllabusNode(
            chapter_id=f"ch_{len(nodes) + 1}", title=title[:80], slide_range=(start, index - 1), depth=depth,
            summary=(chapter.why if chapter else "") or plan.slides[start].key_message,
            key_concepts=(chapter.key_concepts if chapter else [])[:8] or [title[:48]],
            why=chapter.why if chapter else "", objectives=chapter.objectives if chapter else [],
            prerequisites=chapter.prerequisites if chapter else [],
            misconceptions=chapter.misconceptions if chapter else [],
            recap_after=[i for i in range(start, index) if plan.slides[i].recap_after],  # normalized by SyllabusNode
        )
        sync_chapter_concepts(node)
        nodes.append(node)
        start = index
    return nodes


def html_key(user_id: str, project_id: str, index: int) -> str:
    return f"{user_id}/projects/{project_id}/slides/{index:04d}.html"


def save_deck(user_id: str, project_id: str, deck: BuiltDeck, storage: StorageBackend, db: Session) -> None:
    """Store PNGs, the authored HTML (for later edits), a PDF of the deck, and the slide rows."""
    images = []
    for slide in deck.slides:
        storage.save_bytes(html_key(user_id, project_id, slide.index), slide.html.encode("utf-8"))
        images.append(Image.open(io.BytesIO(slide.png)).convert("RGB"))
    if images:
        pdf = io.BytesIO()
        images[0].save(pdf, format="PDF", resolution=144.0, save_all=True, append_images=images[1:])
        storage.save_bytes(deck_key(user_id, project_id), pdf.getvalue())
    for row in db.exec(select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)).all():
        db.delete(row)
    db.flush()
    for slide in deck.slides:
        key = storage.save_bytes(slide_key(user_id, project_id, slide.index), slide.png)
        db.add(SlideRecord(user_id=user_id, project_id=project_id, slide_index=slide.index,
                           text_content=slide.text.strip(), image_asset_key=key,
                           teaching_notes=teaching_notes(deck.plan, slide)))
    project = db.get(ProjectRecord, (user_id, project_id))
    if project is not None:
        project.deck_asset_key = deck_key(user_id, project_id)
        project.total_slides = len(deck.slides)
        db.add(project)
    db.flush()
