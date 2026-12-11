"""Build a lecture deck end to end, and rebuild single slides of a saved one.

  plan_lecture     the professor's plan: why, prerequisites, objectives, chapters, slide plan
  _build_slide     each slide written for its own content, then rendered, reviewed, repaired
                   (and at most one fresh composition): see ``slide_build.py``
  build_one_slide  the same for one slide of a saved plan, avoiding its previous problems
  teaching_notes   what the tutor and the course view get out of the plan, per slide

Saving (PNGs, PDF, plan, slide and quality rows) lives in ``persist.py``.
``build_deck`` reports progress through a callback so the API can show it, and hands each plan and
finished slide to the caller as soon as it exists (``on_plan``, ``on_slide``) so they can be saved early.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Awaitable, Callable, Optional, Sequence

from backend.authoring.plan import LectureLength, LecturePlan, plan_lecture
from backend.authoring.render import SlideRenderer
from backend.authoring.slide_build import BuiltSlide, _build_slide, footer_title  # footer_title: re-exported
from backend.curriculum.progress import sync_chapter_concepts
from backend.llm.router import ModelRouter
from backend.state.models import CourseBrief, Depth, Prerequisite, SyllabusNode

AUTHOR_PARALLEL = 5


@dataclass
class Progress:
    stage: str  # planning | writing | saving | done | failed
    done: int = 0
    total: int = 0
    message: str = ""


ProgressFn = Callable[[Progress], None]


@dataclass
class BuiltDeck:
    plan: LecturePlan
    slides: list[BuiltSlide]


PlanCallback = Callable[[LecturePlan], Awaitable[None]]
SlideCallback = Callable[[LecturePlan, BuiltSlide], Awaitable[None]]


async def build_deck(
    router: ModelRouter,
    renderer: SlideRenderer,
    *,
    prompt: str,
    notes: str = "",
    depth: Depth = "intuition",
    length: LectureLength = "medium",
    progress: Optional[ProgressFn] = None,
    on_plan: Optional[PlanCallback] = None,
    on_slide: Optional[SlideCallback] = None,
    parallel: int = AUTHOR_PARALLEL,
) -> BuiltDeck:
    """Plan, then write every slide. ``on_plan`` runs before any slide is built, and ``on_slide`` as each
    slide finishes, so the caller can save it while the rest are still being drawn.

    Slides START in index order: the semaphore is FIFO and the tasks are created in order. Readiness
    (the caller's contiguous prefix of saved slides) depends on that, so keep it.
    """
    report = progress or (lambda _p: None)
    report(Progress("planning", 0, 1, "Designing the lecture: why it matters, what you need to know, objectives"))
    plan = await plan_lecture(router, prompt=prompt, notes=notes, depth=depth, length=length)
    total = len(plan.slides)
    if on_plan is not None:
        await on_plan(plan)
    report(Progress("writing", 0, total, f"Writing {total} slides"))
    slots = asyncio.Semaphore(parallel)  # free-tier keys use fewer: their rate limits are low
    finished = 0

    async def build(index: int) -> BuiltSlide:
        nonlocal finished
        async with slots:
            slide = await _build_slide(router, renderer, plan, index)
        if on_slide is not None:
            await on_slide(plan, slide)
        finished += 1
        report(Progress("writing", finished, total, f"{finished} of {total} slides written and checked"))
        return slide

    tasks = [asyncio.ensure_future(build(i)) for i in range(total)]
    try:
        slides = await asyncio.gather(*tasks)
    except BaseException:
        # One slide failed: stop the others now, so nothing keeps writing into a generation that has ended.
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return BuiltDeck(plan=plan, slides=list(slides))


async def build_one_slide(
    router: ModelRouter,
    renderer: SlideRenderer,
    plan: LecturePlan,
    index: int,
    *,
    avoid: Optional[Sequence[str]] = None,
    request: str = "",
    page_label: Optional[str] = None,
) -> BuiltSlide:
    """Rebuild one slide of a saved plan. ``avoid`` are the problems its current version had, so the
    author takes a different composition; ``request`` is the student's own words (e.g. "simpler").
    ``page_label`` replaces the footer counter, for slides outside the numbered deck."""
    return await _build_slide(router, renderer, plan, index, avoid=tuple(avoid or ()), request=request.strip(),
                              page_label=page_label)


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
