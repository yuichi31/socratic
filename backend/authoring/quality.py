"""How one slide's build went, and the summary of a whole deck.

Pure data and arithmetic: no model, browser, storage or DB calls. ``slide_build``
fills a ``SlideQuality`` as it writes, renders and reviews a slide; ``persist``
stores it as a row per slide; the API reports ``deck_summary`` over those rows.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Iterable


@dataclass
class SlideQuality:
    index: int = 0
    attempts: int = 0  # author-role calls spent on this slide (author, repair, fresh)
    first_issues: list[str] = field(default_factory=list)  # measured audit issues of the first render
    review_problems: list[str] = field(default_factory=list)  # every problem the vision review(s) raised
    final_issues: list[str] = field(default_factory=list)  # measured audit issues of the shipped version
    # ``repaired`` and ``fresh_attempt`` are about the shipped version: a fresh attempt may have been
    # tried and not shipped, in which case ``fresh_attempt`` is True and ``repaired`` is False.
    repaired: bool = False  # the shipped version is the repair
    fresh_attempt: bool = False  # a fresh composition was requested (whether or not it shipped)
    fallback: bool = False  # the plain fallback card was shipped (author or render failed)
    coverage: float = 1.0  # share of the content area carrying text or graphics, shipped version
    seconds: float = 0.0  # wall time spent on this slide
    clean_first_pass: bool = False  # no measured issues and the review passed on the first render
    # no measured issues on the shipped version, and its review did not fail (no verdict counts as no failure)
    clean_final: bool = False
    computed: bool = False  # its numbers and plot points were computed by running code before authoring

    def to_dict(self) -> dict:
        return asdict(self)


def _rate(count: int, total: int) -> float:
    return count / total if total else 0.0


def deck_summary(qualities: Iterable[SlideQuality]) -> dict:
    items = list(qualities)
    slides = len(items)
    return {
        "slides": slides,
        "clean_first_pass_rate": _rate(sum(q.clean_first_pass for q in items), slides),
        "clean_final_rate": _rate(sum(q.clean_final for q in items), slides),
        "repaired": sum(q.repaired for q in items),
        "fresh_attempts": sum(q.fresh_attempt for q in items),
        "fallbacks": sum(q.fallback for q in items),
        "computed": sum(q.computed for q in items),
        "mean_coverage": sum(q.coverage for q in items) / slides if slides else 0.0,
        "mean_seconds": sum(q.seconds for q in items) / slides if slides else 0.0,
    }
