"""Build one slide: author, render and audit, review, repair, and at most one fresh composition.

The sequence for each slide is: author (retried once if its JSON is unusable), render with
the in-page audit, vision review, then one repair and, if the repaired version still has
problems, a fresh attempt that must choose a different composition. The shipped version is
the best by ``(measured issues, review problems)``; on a tie the later version wins.

Spending is bounded by named constants: a slide costs at most ``MAX_AUTHOR_CALLS``
author-role calls, and a slide whose author or render fails is replaced by a plain fallback
card. The model calls sit behind ``author_slide`` / ``repair_slide`` / ``review_slide`` and the
browser behind ``SlideRenderer``, so tests drive this with scripted replies and a fake renderer.
"""

from __future__ import annotations

import html as html_lib
import logging
import time
from dataclasses import dataclass, field
from typing import Optional, Sequence

from backend.authoring.author import author_slide, repair_slide, review_slide
from backend.authoring.compute import SlideFacts, compute_slide_facts
from backend.authoring.design import page_html, sanitize_fragment
from backend.authoring.plan import LecturePlan
from backend.authoring.quality import SlideQuality
from backend.authoring.render import Anchor, RendererUnavailable, RenderResult, SlideRenderer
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
    html: str
    png: bytes
    text: str
    anchors: list[Anchor] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)  # what was found before the final version
    repaired: bool = False  # the shipped version is the repair
    quality: SlideQuality = field(default_factory=SlideQuality)

    def __post_init__(self) -> None:
        self.quality.index = self.index


@dataclass
class _Version:
    origin: str  # first | repair | fresh
    html: str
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


def slide_page(plan: LecturePlan, index: int, fragment: str, page_label: Optional[str] = None) -> str:
    """The full page for one slide; ``page_label`` replaces the "n / N" footer counter (extra slides)."""
    chapter = plan.chapter_of(plan.slides[index])
    return page_html(fragment, deck_title=footer_title(plan), chapter=chapter.title if chapter else "",
                     index=index, total=len(plan.slides), label=page_label)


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


def _elapsed(started: float) -> float:
    return time.monotonic() - started


async def _fallback(
    renderer: SlideRenderer, plan: LecturePlan, index: int, problems: list[str], calls: int, started: float,
    page_label: Optional[str] = None,
) -> BuiltSlide:
    html = _fallback_slide_html(plan, index)
    rendered = await renderer.render(slide_page(plan, index, html, page_label))
    quality = SlideQuality(
        index=index, attempts=calls, final_issues=list(rendered.issues), fallback=True,
        coverage=rendered.coverage, seconds=_elapsed(started),
    )
    return BuiltSlide(index, html, rendered.png, rendered.text, rendered.anchors, problems=problems, quality=quality)


async def _version(router: ModelRouter, plan: LecturePlan, index: int, origin: str, html: str,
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
    return _Version(origin, html, rendered, review_problems, review_passed, fix)


async def _repaired(router: ModelRouter, renderer: SlideRenderer, plan: LecturePlan, index: int,
                    first: _Version, facts: Optional[SlideFacts] = None,
                    page_label: Optional[str] = None) -> Optional[_Version]:
    notes = first.problems + ([f"Suggested fix: {first.fix}"] if first.fix else [])
    try:
        html = sanitize_fragment(await repair_slide(router, plan, index, first.html, notes, first.rendered.png, facts))
        rendered = await renderer.render(slide_page(plan, index, html, page_label))
    except Exception as exc:
        log.warning("slide %d repair failed: %s", index + 1, exc)
        return None
    return await _version(router, plan, index, "repair", html, rendered, facts)


async def _fresh(router: ModelRouter, renderer: SlideRenderer, plan: LecturePlan, index: int,
                 avoid: Sequence[str], request: str, facts: Optional[SlideFacts] = None,
                 page_label: Optional[str] = None) -> Optional[_Version]:
    try:
        html = sanitize_fragment(await author_slide(router, plan, index, facts, avoid=avoid, request=request))
        rendered = await renderer.render(slide_page(plan, index, html, page_label))
    except Exception as exc:
        log.warning("slide %d fresh attempt failed: %s", index + 1, exc)
        return None
    return await _version(router, plan, index, "fresh", html, rendered, facts)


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
    rendered = shipped.rendered
    return BuiltSlide(index, shipped.html, rendered.png, rendered.text, rendered.anchors,
                      problems=first.problems, repaired=quality.repaired, quality=quality)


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
    # Numeric slides get their numbers and plot points computed by running code first (None otherwise).
    facts = await compute_slide_facts(router, plan, index)
    calls = 0
    html, last_exc = "", None
    for _ in range(AUTHOR_ATTEMPTS):
        calls += 1
        try:
            html = sanitize_fragment(await author_slide(router, plan, index, facts, avoid=avoid, request=request))
            break
        except Exception as exc:
            last_exc = exc
            log.warning("slide %d author attempt %d failed: %s", index + 1, calls, exc)
    else:
        return await _fallback(renderer, plan, index, [f"author failed: {last_exc}"], calls, started, page_label)

    try:
        rendered = await renderer.render(slide_page(plan, index, html, page_label))
    except RendererUnavailable:
        raise
    except Exception as exc:
        log.warning("slide %d initial render failed (%s); rendering fallback card", index + 1, exc)
        return await _fallback(renderer, plan, index, [f"render failed: {exc}"], calls, started, page_label)

    first = await _version(router, plan, index, "first", html, rendered, facts)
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
