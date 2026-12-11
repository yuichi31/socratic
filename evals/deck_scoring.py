"""Scores for the lecture quality suite: is the plan well formed, and did the slides come out clean.

Pure arithmetic over a finished plan and the deck summary of its slide qualities.
No model, browser, storage or clock calls: ``scripts/deck_eval.py`` gathers the
inputs and reports the result.

The score is 0-100 from four parts, with the weights named below:
  * the plan checks (did the professor's plan follow the house rules);
  * the slides that shipped clean (first render, and the shipped version);
  * the share of slides that did not fall back to the plain card;
  * the content coverage of the slides, up to a target.
Time and cost are reported beside the score, never inside it.
"""

from __future__ import annotations

import re
from typing import Mapping, Optional

from backend.authoring.plan import LecturePlan
from backend.authoring.plan_prompts import LENGTHS

PLAN_CHECK_WEIGHT = 30
CLEAN_FINAL_WEIGHT = 35
CLEAN_FIRST_PASS_WEIGHT = 15
NO_FALLBACK_WEIGHT = 10
COVERAGE_WEIGHT = 10
WEIGHTS: dict[str, int] = {
    "plan_checks": PLAN_CHECK_WEIGHT,
    "clean_final_rate": CLEAN_FINAL_WEIGHT,
    "clean_first_pass_rate": CLEAN_FIRST_PASS_WEIGHT,
    "no_fallbacks": NO_FALLBACK_WEIGHT,
    "mean_coverage": COVERAGE_WEIGHT,
}
COVERAGE_TARGET = 0.6  # a slide that fills less than this share of its area is penalised pro rata

MAX_HEADLINE_CHARS = 95
MIN_HEADLINE_WORDS = 5  # the fallback test for a full sentence when there is no final stop
MIN_WHY_SENTENCES = 2
PREREQUISITE_RANGE = (2, 5)
OBJECTIVE_RANGE = (3, 5)
BANNED_OBJECTIVE_OPENERS = ("understand", "learn")
OPENING_WINDOW = 5  # slides in which an intro or overview must appear after the title
CLOSING_WINDOW = 3  # slides in which practice, synthesis or summary must appear at the end
OPENING_ROLE = "title"
OPENING_SUPPORT_ROLES = frozenset({"intro", "overview"})
CLOSING_ROLES = frozenset({"practice", "synthesis", "summary"})
WORKED_EXAMPLE_ROLE = "worked_example"
_SENTENCE_BREAK = re.compile(r"(?<=[.!?])\s+")


def _sentence_count(text: str) -> int:
    return len([part for part in _SENTENCE_BREAK.split(text.strip()) if part])


def _is_sentence(headline: str) -> bool:
    text = headline.strip()
    return bool(text) and (text[-1] in ".!?" or len(text.split()) >= MIN_HEADLINE_WORDS)


def plan_checks(plan: LecturePlan, length: Optional[str] = None) -> dict[str, bool]:
    """Each house rule for a lecture plan, as a named pass or fail. ``length`` is the length the
    deck was asked for; without it the slide count is checked against all the lengths together."""
    slides = plan.slides
    if length is not None:
        spec = LENGTHS[length]
        count_range = (spec.min_slides, spec.max_slides)
    else:
        count_range = (min(s.min_slides for s in LENGTHS.values()), max(s.max_slides for s in LENGTHS.values()))
    chapters = {slide.chapter for slide in slides}
    objectives = [o.strip() for o in plan.objectives if o.strip()]
    opening = [s.role for s in slides[:OPENING_WINDOW]]
    closing = [s.role for s in slides[-CLOSING_WINDOW:]]
    return {
        "why_two_sentences": _sentence_count(plan.why) >= MIN_WHY_SENTENCES,
        "hook_present": bool(plan.hook.strip()),
        "prerequisites_2_to_5": PREREQUISITE_RANGE[0] <= len(plan.prerequisites) <= PREREQUISITE_RANGE[1],
        "prerequisites_have_refresher_and_check": bool(plan.prerequisites) and all(
            p.refresher.strip() and p.check_question.strip() for p in plan.prerequisites),
        "objectives_3_to_5": OBJECTIVE_RANGE[0] <= len(objectives) <= OBJECTIVE_RANGE[1],
        "objectives_not_understand_or_learn": bool(objectives) and not any(
            o.lower().startswith(BANNED_OBJECTIVE_OPENERS) for o in objectives),
        "slide_count_in_range": count_range[0] <= len(slides) <= count_range[1],
        "opening_roles": bool(slides) and slides[0].role == OPENING_ROLE and bool(
            OPENING_SUPPORT_ROLES & set(opening)),
        "closing_roles": bool(CLOSING_ROLES & set(closing)),
        "has_worked_example": any(s.role == WORKED_EXAMPLE_ROLE for s in slides),
        "recap_point_per_chapter": bool(chapters) and all(
            any(s.recap_after for s in slides if s.chapter == chapter) for chapter in chapters),
        "headlines_within_95_chars": bool(slides) and all(len(s.headline) <= MAX_HEADLINE_CHARS for s in slides),
        "headlines_are_sentences": bool(slides) and all(_is_sentence(s.headline) for s in slides),
    }


def _rate(value: object) -> float:
    return min(max(float(value or 0.0), 0.0), 1.0)


def deck_score(plan_checks: Mapping[str, bool], quality_summary: Mapping[str, float], seconds: float,
               cost_usd: Optional[float]) -> dict:
    """A 0-100 score with its parts. ``quality_summary`` is ``quality.deck_summary``'s output."""
    passed = sum(bool(v) for v in plan_checks.values())
    total = len(plan_checks)
    slides = int(quality_summary.get("slides", 0) or 0)
    fallbacks = int(quality_summary.get("fallbacks", 0) or 0)
    coverage = float(quality_summary.get("mean_coverage", 0.0) or 0.0)

    plan_part = PLAN_CHECK_WEIGHT * (passed / total if total else 0.0)
    final_part = CLEAN_FINAL_WEIGHT * _rate(quality_summary.get("clean_final_rate"))
    first_part = CLEAN_FIRST_PASS_WEIGHT * _rate(quality_summary.get("clean_first_pass_rate"))
    fallback_part = NO_FALLBACK_WEIGHT * (1 - min(fallbacks / slides, 1.0) if slides else 0.0)
    coverage_part = COVERAGE_WEIGHT * min(max(coverage, 0.0) / COVERAGE_TARGET, 1.0)
    components = {
        "plan_checks": plan_part,
        "clean_final_rate": final_part,
        "clean_first_pass_rate": first_part,
        "no_fallbacks": fallback_part,
        "mean_coverage": coverage_part,
    }
    return {
        "score": round(sum(components.values()), 1),
        "components": {k: round(v, 2) for k, v in components.items()},
        "weights": dict(WEIGHTS),
        "metrics": {
            "plan_checks_passed": passed,
            "plan_checks_total": total,
            "failed_plan_checks": sorted(k for k, v in plan_checks.items() if not v),
            "slides": slides,
            "clean_final_rate": _rate(quality_summary.get("clean_final_rate")),
            "clean_first_pass_rate": _rate(quality_summary.get("clean_first_pass_rate")),
            "fallbacks": fallbacks,
            "repaired": int(quality_summary.get("repaired", 0) or 0),
            "fresh_attempts": int(quality_summary.get("fresh_attempts", 0) or 0),
            "computed": int(quality_summary.get("computed", 0) or 0),
            "mean_coverage": coverage,
        },
        "seconds": round(seconds, 1),  # reported, not scored
        "cost_usd": cost_usd,  # reported, not scored
    }


WORST_COUNT = 3


def suite_summary(results: list[Mapping]) -> dict:
    """Across topics. A failed topic (``error`` set) has no score: it is counted as failed and listed first
    among the worst. Mean and min are over the topics that were scored."""
    scored = [r["score"] for r in results if r.get("error") is None and r.get("score") is not None]
    failed = [r for r in results if r.get("error") is not None]
    quality = [r["quality"] for r in results if r.get("quality")]

    def total(key: str) -> int:
        return sum(int(q.get(key, 0) or 0) for q in quality)

    ordered = sorted(
        results,
        key=lambda r: (r.get("error") is None, r["score"] if r.get("error") is None and r.get("score") is not None
                       else 0.0),
    )
    worst = [
        {"id": r["id"], "score": r.get("score") if r.get("error") is None else None, "error": r.get("error")}
        for r in ordered[:WORST_COUNT]
    ]
    return {
        "topics": len(results),
        "failed": len(failed),
        "scored": len(scored),
        "mean_score": round(sum(scored) / len(scored), 1) if scored else None,
        "min_score": min(scored) if scored else None,
        "worst": worst,
        "slides": total("slides"),
        "fallbacks": total("fallbacks"),
        "repaired": total("repaired"),
        "fresh_attempts": total("fresh_attempts"),
        "seconds": round(sum(float(r.get("seconds", 0.0) or 0.0) for r in results), 1),
        "cost_usd": round(sum(float(r.get("cost_usd") or 0.0) for r in results), 6),
        "unpriced_calls": sum(int(r.get("unpriced_calls", 0) or 0) for r in results),
    }
