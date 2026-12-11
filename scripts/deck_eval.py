"""Lecture quality suite: build every fixed topic with the real models and score the results.

  uv run python scripts/deck_eval.py                        # all 15 topics (costs money, needs Chrome/Edge)
  uv run python scripts/deck_eval.py --topics btree-indexes,backpropagation --concurrency 2
  uv run python scripts/deck_eval.py --dry-run              # validate the topics and print the plan, free
  uv run python scripts/deck_eval.py --expensive            # the models in .env (default: cheap / free tier)

Each topic is built with ``build_deck`` through the real ``ModelRouter``; every
slide PNG is kept under ``<out>/<timestamp>/<topic>/NN.png``. The run writes
``report.json`` (everything), ``report.md`` (a table) and ``index.html`` (a
gallery to eyeball). Scoring is in ``evals/deck_scoring.py``, topics in
``evals/deck_topics.py`` and the report text in ``evals/deck_report.py``. This
file owns the I/O: the router and recorder per topic, the PNGs and the files.

A topic that raises is recorded as failed (with its error) and the run goes on.
Exit codes: 0 the run finished (failed topics are listed in the report), 2 it
could not start (no GEMINI_API_KEY, no Chrome or Edge, a bad topic id).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from dataclasses import asdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.authoring.pipeline import AUTHOR_PARALLEL, BuiltDeck, build_deck  # noqa: E402
from backend.authoring.quality import deck_summary  # noqa: E402
from backend.authoring.render import ChromeRenderer, SlideRenderer, find_browser  # noqa: E402
from backend.config import Settings, get_settings  # noqa: E402
from backend.llm.router import ModelRouter  # noqa: E402
from backend.model_profile import add_profile_flags, apply_profile, describe_models, profile_from_args  # noqa: E402
from backend.telemetry.pricing import cost_usd  # noqa: E402
from backend.telemetry.recorder import CallOutcome  # noqa: E402
from evals.deck_report import gallery_html, report_markdown  # noqa: E402
from evals.deck_scoring import deck_score, plan_checks, suite_summary  # noqa: E402
from evals.deck_topics import Topic, load_topics, select_topics  # noqa: E402

DEFAULT_OUT = Path("data/deck_eval")
DEFAULT_CONCURRENCY = 1
EXIT_CANNOT_START = 2


class CallLog:
    """A telemetry recorder that keeps every call's outcome, for one topic's cost."""

    def __init__(self) -> None:
        self.outcomes: list[CallOutcome] = []

    def record_call(self, outcome: CallOutcome) -> None:
        self.outcomes.append(outcome)


def _cost(outcomes: list[CallOutcome], today: date) -> tuple[float, int]:
    """Total USD of the calls whose price is known, and how many calls had no price (not counted)."""
    total, unpriced = 0.0, 0
    for outcome in outcomes:
        price = cost_usd(outcome.model, outcome.tokens, today)
        if price is None:
            unpriced += 1
        else:
            total += price
    return total, unpriced


def _save_slides(deck: BuiltDeck, topic: Topic, run_dir: Path) -> list[dict]:
    topic_dir = run_dir / topic.id
    topic_dir.mkdir(parents=True, exist_ok=True)
    rows = []
    for slide in deck.slides:
        name = f"{slide.index + 1:02d}.png"
        (topic_dir / name).write_bytes(slide.png)
        planned = deck.plan.slides[slide.index]
        rows.append({
            "number": slide.index + 1,
            "file": f"{topic.id}/{name}",  # relative to the run folder, for index.html
            "role": planned.role,
            "headline": planned.headline,
            "problems": list(slide.problems),
            "fallback": slide.quality.fallback,
            "repaired": slide.quality.repaired,
            "coverage": slide.quality.coverage,
            "clean_final": slide.quality.clean_final,
        })
    return rows


async def run_topic(
    topic: Topic,
    *,
    make_router: Callable[[CallLog], ModelRouter],
    renderer: SlideRenderer,
    run_dir: Path,
    today: date,
    parallel: int = AUTHOR_PARALLEL,
) -> dict:
    """Build one topic, save its slides and score it. Never raises: a failure comes back as ``error``."""
    log = CallLog()
    router = make_router(log)
    base = {"id": topic.id, "prompt": topic.prompt, "depth": topic.depth, "length": topic.length}
    started = time.perf_counter()
    try:
        deck = await build_deck(router, renderer, prompt=topic.prompt, notes=topic.notes, depth=topic.depth,
                                length=topic.length, parallel=parallel)
        seconds = time.perf_counter() - started
        rows = _save_slides(deck, topic, run_dir)
        checks = plan_checks(deck.plan, topic.length)
        quality = deck_summary(slide.quality for slide in deck.slides)
        cost, unpriced = _cost(log.outcomes, today)
        scored = deck_score(checks, quality, seconds, cost)
        return {
            **base, "error": None, "score": scored["score"], "score_detail": scored, "checks": checks,
            "quality": quality, "slides": quality["slides"], "seconds": round(seconds, 1), "cost_usd": cost,
            "unpriced_calls": unpriced, "calls": len(log.outcomes), "slide_rows": rows,
            "plan_title": deck.plan.title, "quality_by_slide": [asdict(s.quality) for s in deck.slides],
        }
    except Exception as exc:  # one broken topic must not stop the suite
        seconds = time.perf_counter() - started
        cost, unpriced = _cost(log.outcomes, today)
        return {
            **base, "error": f"{type(exc).__name__}: {exc}", "score": None, "score_detail": None, "checks": None,
            "quality": None, "slides": 0, "seconds": round(seconds, 1), "cost_usd": cost,
            "unpriced_calls": unpriced, "calls": len(log.outcomes), "slide_rows": [],
        }
    finally:
        await router.aclose()


def _print_plan(topics: list[Topic], profile: str) -> None:
    print(f"Model profile: {profile} (set by the launch flag; nothing is called in a dry run)")
    print(f"{'id':<32} {'length':<7} {'depth':<15} notes  prompt")
    for t in topics:
        print(f"{t.id:<32} {t.length:<7} {t.depth:<15} {'yes' if t.notes else 'no':<6} {t.prompt[:70]}")
    print(f"\n{len(topics)} topic(s); nothing was built (--dry-run).")


async def run_suite(topics: list[Topic], settings: Settings, browser: str, out_dir: Path, concurrency: int,
                    today: date) -> Path:
    """Build and score every topic, then write report.json / report.md / index.html. The report
    records the model profile and the models in use, so cheap and expensive runs are never compared by mistake."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    run_dir = out_dir / stamp
    run_dir.mkdir(parents=True, exist_ok=True)
    started_at = datetime.now(timezone.utc).isoformat()
    slots = asyncio.Semaphore(max(1, concurrency))
    done = 0

    async with ChromeRenderer(browser) as renderer:
        async def one(topic: Topic) -> dict:
            nonlocal done
            async with slots:
                result = await run_topic(
                    topic, make_router=lambda log: ModelRouter(settings, recorder=log), renderer=renderer,
                    run_dir=run_dir, today=today, parallel=settings.deck_parallel,
                )
            done += 1
            status = f"score {result['score']}" if result["error"] is None else f"FAILED: {result['error']}"
            print(f"[{done}/{len(topics)}] {topic.id}: {status}", flush=True)
            return result

        results = await asyncio.gather(*(one(t) for t in topics))

    summary = suite_summary(results)
    profile_line = describe_models(settings)
    if settings.free_tier:  # the free key is not billed: the $ column is what the same run would cost on the paid key
        profile_line += " Costs below are list prices; actual spend on the free-tier key is $0."
    report = {"started": started_at, "finished": datetime.now(timezone.utc).isoformat(), "stamp": stamp,
              "model_profile": settings.profile, "free_tier": settings.free_tier, "models": profile_line,
              "summary": summary, "results": results}
    (run_dir / "report.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    (run_dir / "report.md").write_text(
        report_markdown(results, summary, stamp=stamp, profile=profile_line), encoding="utf-8")
    (run_dir / "index.html").write_text(gallery_html(results, stamp=stamp), encoding="utf-8")
    return run_dir


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--topics", help="comma-separated topic ids (default: all)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="where run folders are written")
    parser.add_argument("--concurrency", type=int, default=DEFAULT_CONCURRENCY,
                        help="decks built at once (slides inside a deck already run in parallel)")
    parser.add_argument("--dry-run", action="store_true", help="validate the topics and print the plan; no models")
    add_profile_flags(parser)
    args = parser.parse_args(argv)
    profile = profile_from_args(args)
    apply_profile(profile)  # before get_settings() reads the environment

    try:
        topics = select_topics(load_topics(), [t.strip() for t in args.topics.split(",")] if args.topics else None)
    except (ValueError, OSError) as exc:
        print(f"deck_eval: {exc}", file=sys.stderr)
        return EXIT_CANNOT_START
    if args.dry_run:
        _print_plan(topics, profile)
        return 0

    settings = get_settings()
    if not settings.gemini_api_key:
        print("deck_eval: this suite calls the real models; set GEMINI_API_KEY in .env first", file=sys.stderr)
        return EXIT_CANNOT_START
    browser = find_browser(settings.slide_browser)
    if not browser:
        print("deck_eval: slides are drawn in Chrome or Edge; install one or set SLIDE_BROWSER in .env",
              file=sys.stderr)
        return EXIT_CANNOT_START

    run_dir = asyncio.run(run_suite(topics, settings, browser, args.out, args.concurrency,
                                    datetime.now(timezone.utc).date()))
    print(f"\nreport: {run_dir / 'report.md'}\ngallery: {run_dir / 'index.html'}")
    print((run_dir / "report.md").read_text(encoding="utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
