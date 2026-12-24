"""Build one slide: author, draw and check, review, repair, and at most one fresh attempt.

The sequence for each slide is: author (retried once if its JSON is unusable), draw with the slide engine and measure,
vision review, then one repair and, if the repaired version still has problems, a fresh attempt that must choose a
different figure. The shipped version is the best by ``(measured issues, review problems)``; on a tie the later wins.

Chapter openings and the road map say what the plan already says, so they are composed from it without a model
(``planned_spec``).

Spending is bounded by named constants: a slide costs at most ``MAX_AUTHOR_CALLS``
author-role calls, and a slide whose author or render fails is replaced by a plain fallback
slide. The model calls sit behind ``author_slide`` / ``repair_slide`` / ``review_slide`` and the
browser behind ``SlideRenderer``, so tests drive this with scripted replies and a fake renderer.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from typing import Optional, Sequence

from backend.authoring.author import author_slide, repair_slide, review_slide
from backend.authoring.compute import SlideFacts, compute_slide_facts
from backend.authoring.design import spec_fragment, spec_page
from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.authoring.quality import SlideQuality
from backend.authoring.render import Anchor, RendererUnavailable, RenderResult, SlideRenderer
from backend.authoring.spec import Item, Points, Route, SlideSpec, problems, words
from backend.llm.router import ModelRouter

log = logging.getLogger(__name__)

MAX_FOOTER_TITLE = 48
AUTHOR_ATTEMPTS = 2  # the author is asked again once if its JSON is unusable
MAX_FRESH_ATTEMPTS = 1  # a version still failing after repair gets this many new compositions
MAX_AUTHOR_CALLS = 3  # author + repair + fresh: the most author-role calls one slide may cost
REVIEW_WITHOUT_DETAIL = "the review did not pass this slide"  # a failed review that listed nothing


@dataclass
class BuiltSlide:
    index: int
    html: str  # the drawing, to store and export
    png: bytes
    text: str
    spec: Optional[dict] = None  # what it was drawn from: the live slide in the lesson
    anchors: list[Anchor] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)  # what was found before the final version
    repaired: bool = False  # the shipped version is the repair
    quality: SlideQuality = field(default_factory=SlideQuality)

    def __post_init__(self) -> None:
        self.quality.index = self.index


@dataclass
class _Version:
    origin: str  # first | repair | fresh
    spec: SlideSpec
    rendered: RenderResult
    review_problems: list[str]
    review_passed: Optional[bool]  # None: no verdict, because the review call failed
    fix: str = ""

    @property
    def issues(self) -> list[str]:
        return self.rendered.issues

    @property
    def problems(self) -> list[str]:
        return self.rendered.issues + self.review_problems

    @property
    def key(self) -> tuple[int, int]:
        return (len(self.rendered.issues), len(self.review_problems))


def footer_title(plan: LecturePlan) -> str:
    title = (plan.short_title or plan.title).strip()
    if len(title) <= MAX_FOOTER_TITLE:
        return title
    cut = title[:MAX_FOOTER_TITLE].rsplit(" ", 1)[0].rstrip(",:;-")
    return cut + "…"


def slide_page(plan: LecturePlan, index: int, spec: SlideSpec, page_label: Optional[str] = None) -> str:
    """The full page for one slide; ``page_label`` replaces the "n / N" footer counter (extra slides)."""
    chapter = plan.chapter_of(plan.slides[index])
    return spec_page(spec.to_json(), deck_title=footer_title(plan), chapter=chapter.title if chapter else "",
                     index=index, total=len(plan.slides), label=page_label)


def _clip(text: str, limit: int) -> str:
    """At most ``limit`` words, ending at the end of a sentence when one is in reach."""
    text = " ".join(text.split())
    if words(text) <= limit:
        return text
    first = re.split(r"(?<=[.!?])\s", text)[0]
    if words(first) <= limit:
        return first
    return " ".join(text.split()[:limit]).rstrip(",;:-–") + "…"


def _question(text: str) -> str:
    """A question to leave on the slide, if it is short enough to be one."""
    text = _clip(text, 24)
    return text if text.endswith("?") else ""


def planned_spec(plan: LecturePlan, index: int) -> Optional[SlideSpec]:
    """The slides that only repeat the plan, or None when an author has to write it."""
    slide = plan.slides[index]
    if slide.role == "section_intro":
        chapter = plan.chapter_of(slide)
        return SlideSpec(kind="section", number=slide.chapter, headline=chapter.title if chapter else slide.headline,
                         lede=_clip(slide.key_message, 18), ask=_question(slide.check_question))
    if slide.role == "overview" and 2 <= len(plan.chapters) <= 6:
        return SlideSpec(headline=slide.headline, figure=Route(
            type="route", here=slide.chapter - 1, stops=[Item(title=c.title) for c in plan.chapters]))
    return None


def _movable(spec: SlideSpec, plan: LecturePlan) -> None:
    """What the lecture lets the student move stays movable on every slide whose figure depends on it."""
    levers = {v.id: v for v in plan.example.values if v.min is not None and v.max is not None} if plan.example else {}
    for value in spec.values:
        lever = levers.get(value.id)
        if lever is not None and value.min is None and value.max is None and lever.min <= value.value <= lever.max:
            value.min, value.max, value.step = lever.min, lever.max, value.step or lever.step


_ACRONYM = re.compile(r"\b[A-Z][A-Z0-9]{1,5}\b")


def _capitals(headline: str, plan: LecturePlan) -> str:
    """"The kv cache" as "The KV cache": sentence case is asked for, and small models apply it to acronyms too."""
    known = " ".join([plan.title, *(c for chapter in plan.chapters for c in chapter.key_concepts), *(s.headline for s in plan.slides)])
    names = {a.lower(): a for a in _ACRONYM.findall(known)} if not known.isupper() else {}
    return re.sub(r"\b[a-z][a-z0-9]{1,5}\b", lambda m: names.get(m[0], m[0]) if m[0] not in _WORDS else m[0], headline)


# Words that are also acronyms somewhere.
_WORDS = frozenset("a all an and are as at be by can do for go he if in is it may no not of on one or out set so the to up us was we who".split())


def shaped(spec: SlideSpec, plan: LecturePlan, slide: PlannedSlide) -> SlideSpec:
    """What follows from the slide's place in the lecture rather than from its author."""
    spec.kind = "title" if slide.role == "title" else "content"
    spec.number = None
    spec.headline = _capitals(spec.headline, plan)
    _movable(spec, plan)
    if slide.role in ("title", "summary", "practice"):
        spec.ask = ""
    return spec


def _fallback_spec(plan: LecturePlan, index: int) -> SlideSpec:
    """A plain slide made of the plan's own points, for when authoring or drawing fails."""
    planned = plan.slides[index]
    if planned.role == "title":
        return SlideSpec(kind="title", headline=planned.headline, lede=_clip(planned.key_message, 14))
    items = [Item(title=_clip(point, 16)) for point in planned.content[:4] if point.strip()]
    return SlideSpec(headline=planned.headline, ask=_question(planned.check_question),
                     figure=Points(type="points", items=items or [Item(title=planned.key_message or planned.headline)]))


def _elapsed(started: float) -> float:
    return time.monotonic() - started


async def _fallback(
    renderer: SlideRenderer, plan: LecturePlan, index: int, found: list[str], calls: int, started: float,
    page_label: Optional[str] = None,
) -> BuiltSlide:
    spec = _fallback_spec(plan, index)
    rendered = await renderer.render(slide_page(plan, index, spec, page_label))
    quality = SlideQuality(
        index=index, attempts=calls, final_issues=list(rendered.issues), fallback=True,
        coverage=rendered.coverage, seconds=_elapsed(started),
    )
    return _built(index, spec, rendered, problems=found, quality=quality)


def _built(index: int, spec: SlideSpec, rendered: RenderResult, **rest) -> BuiltSlide:
    data = spec.to_json()
    return BuiltSlide(index, rendered.html or spec_fragment(data), rendered.png, rendered.text, spec=data,
                      anchors=rendered.anchors, **rest)


async def _draw(renderer: SlideRenderer, plan: LecturePlan, index: int, spec: SlideSpec,
                page_label: Optional[str]) -> RenderResult:
    """The drawn slide, with what is wrong with the spec itself listed first."""
    rendered = await renderer.render(slide_page(plan, index, spec, page_label))
    rendered.issues = problems(spec) + rendered.issues
    return rendered


async def _version(router: ModelRouter, plan: LecturePlan, index: int, origin: str, spec: SlideSpec,
                   rendered: RenderResult, facts: Optional[SlideFacts] = None) -> _Version:
    review_problems: list[str] = []
    review_passed: Optional[bool] = None
    fix = ""
    try:
        review = await review_slide(router, plan, index, rendered.png, facts)
        review_passed = review.passed
        if not review.passed:
            review_problems = review.problems or [REVIEW_WITHOUT_DETAIL]
            fix = review.fix
    except Exception as exc:  # the review is a second opinion; the measured audit still applies
        log.warning("slide %d review failed: %s", index + 1, exc)
    return _Version(origin, spec, rendered, review_problems, review_passed, fix)


async def _repaired(router: ModelRouter, renderer: SlideRenderer, plan: LecturePlan, index: int,
                    first: _Version, facts: Optional[SlideFacts] = None,
                    page_label: Optional[str] = None) -> Optional[_Version]:
    notes = first.problems + ([f"Suggested fix: {first.fix}"] if first.fix else [])
    try:
        spec = shaped(await repair_slide(router, plan, index, first.spec, notes, first.rendered.png, facts), plan, plan.slides[index])
        rendered = await _draw(renderer, plan, index, spec, page_label)
    except Exception as exc:
        log.warning("slide %d repair failed: %s", index + 1, exc)
        return None
    return await _version(router, plan, index, "repair", spec, rendered, facts)


async def _fresh(router: ModelRouter, renderer: SlideRenderer, plan: LecturePlan, index: int,
                 avoid: Sequence[str], request: str, facts: Optional[SlideFacts] = None,
                 page_label: Optional[str] = None) -> Optional[_Version]:
    try:
        spec = shaped(await author_slide(router, plan, index, facts, avoid=avoid, request=request), plan, plan.slides[index])
        rendered = await _draw(renderer, plan, index, spec, page_label)
    except Exception as exc:
        log.warning("slide %d fresh attempt failed: %s", index + 1, exc)
        return None
    return await _version(router, plan, index, "fresh", spec, rendered, facts)


def _finish(index: int, versions: list[_Version], calls: int, fresh_made: int, started: float,
            facts: Optional[SlideFacts] = None) -> BuiltSlide:
    first = versions[0]
    shipped = first
    for candidate in versions[1:]:
        if candidate.key <= shipped.key:  # lower is better; a tie goes to the later version
            shipped = candidate
    quality = SlideQuality(
        index=index,
        attempts=calls,
        first_issues=list(first.issues),
        review_problems=list(dict.fromkeys(p for v in versions for p in v.review_problems)),
        final_issues=list(shipped.issues),
        repaired=shipped.origin == "repair",
        fresh_attempt=fresh_made > 0,
        coverage=shipped.rendered.coverage,
        seconds=_elapsed(started),
        clean_first_pass=not first.issues and first.review_passed is True,
        clean_final=not shipped.issues and shipped.review_passed is not False,
        computed=facts is not None,
    )
    return _built(index, shipped.spec, shipped.rendered, problems=first.problems, repaired=quality.repaired, quality=quality)


async def _build_slide(
    router: ModelRouter,
    renderer: SlideRenderer,
    plan: LecturePlan,
    index: int,
    *,
    avoid: Sequence[str] = (),
    request: str = "",
    page_label: Optional[str] = None,
) -> BuiltSlide:
    started = time.monotonic()
    ready = planned_spec(plan, index) if not (avoid or request) else None
    if ready is not None:
        rendered = await _draw(renderer, plan, index, ready, page_label)
        quality = SlideQuality(index=index, final_issues=list(rendered.issues), coverage=rendered.coverage,
                               seconds=_elapsed(started), clean_first_pass=not rendered.issues, clean_final=not rendered.issues)
        return _built(index, ready, rendered, quality=quality)
    # Numeric slides get their numbers and plot points computed by running code first (None otherwise).
    facts = await compute_slide_facts(router, plan, index)
    calls = 0
    spec, last_exc = None, None
    for _ in range(AUTHOR_ATTEMPTS):
        calls += 1
        try:
            spec = shaped(await author_slide(router, plan, index, facts, avoid=avoid, request=request), plan, plan.slides[index])
            break
        except Exception as exc:
            last_exc = exc
            log.warning("slide %d author attempt %d failed: %s", index + 1, calls, exc)
    else:
        return await _fallback(renderer, plan, index, [f"author failed: {last_exc}"], calls, started, page_label)

    try:
        rendered = await _draw(renderer, plan, index, spec, page_label)
    except RendererUnavailable:
        raise
    except Exception as exc:
        log.warning("slide %d initial render failed (%s); rendering fallback card", index + 1, exc)
        return await _fallback(renderer, plan, index, [f"render failed: {exc}"], calls, started, page_label)

    first = await _version(router, plan, index, "first", spec, rendered, facts)
    versions = [first]
    if not first.problems or calls >= MAX_AUTHOR_CALLS:
        return _finish(index, versions, calls, 0, started, facts)

    calls += 1
    repaired = await _repaired(router, renderer, plan, index, first, facts, page_label)
    if repaired is None:
        return _finish(index, versions, calls, 0, started, facts)
    versions.append(repaired)

    current, fresh_made = repaired, 0
    while current.problems and fresh_made < MAX_FRESH_ATTEMPTS and calls < MAX_AUTHOR_CALLS:
        fresh_made += 1
        calls += 1
        fresh = await _fresh(router, renderer, plan, index, current.problems, request, facts, page_label)
        if fresh is None:
            break
        versions.append(fresh)
        current = fresh
    return _finish(index, versions, calls, fresh_made, started, facts)
