"""Eval runner.

  uv run python evals/run_evals.py --mode mock   # free, offline, deterministic
  uv run python evals/run_evals.py --mode live   # real Gemini calls + LLM judge (costs money)
  uv run python evals/run_evals.py --mode live --expensive   # the models in .env (default: cheap / free tier)

Mock mode checks only what the code controls (directives chosen, tools
dispatched, images attached, state transitions). Live mode checks model
behaviour against each fixture's rubric. Exit code 0 = all passed.
"""

from __future__ import annotations

import argparse
import sys
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.config import Settings  # noqa: E402
from evals.fixtures import ALL_FIXTURES  # noqa: E402
from backend.model_profile import add_profile_flags, apply_profile, describe_models, profile_from_args  # noqa: E402
from evals.harness import Check, Fixture, build_context, make_whiteboard_png  # noqa: E402


def run_fixture(fixture: Fixture, mode: str, settings: Settings) -> list[Check]:
    ctx = build_context(mode, settings, fixture.mock_script() if mode == "mock" else None)
    try:
        fixture.run(ctx)
        return fixture.mock_checks(ctx) if mode == "mock" else fixture.live_checks(ctx)
    except Exception as exc:  # a crash is a failed fixture, not a crashed runner
        return [Check("ran without error", False, f"{type(exc).__name__}: {exc}\n{traceback.format_exc(limit=3)}")]
    finally:
        ctx.run(ctx.router.aclose())
        ctx.loop.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=["mock", "live"], required=True)
    parser.add_argument("--only", type=int, action="append", help="run only fixture N (repeatable)")
    parser.add_argument("--verbose", "-v", action="store_true", help="print every check")
    parser.add_argument("--save-assets", type=Path, help="write the generated whiteboard PNG here and exit")
    add_profile_flags(parser)
    args = parser.parse_args(argv)

    if args.save_assets:
        args.save_assets.write_bytes(make_whiteboard_png())
        print(f"wrote {args.save_assets}")
        return 0

    settings = Settings(_env_file=None)
    if args.mode == "live":
        apply_profile(profile_from_args(args))  # before Settings() reads the environment
        settings = Settings()
        print(describe_models(settings))
        missing = [k for k in ("gemini_api_key", "teacher_fast_model", "deep_grader_model") if not getattr(settings, k)]
        if missing:
            print(f"live mode needs {', '.join(m.upper() for m in missing)} in .env", file=sys.stderr)
            return 2

    fixtures = [f for f in ALL_FIXTURES if not args.only or f.number in args.only]
    rows, failed = [], 0
    for fixture in fixtures:
        checks = run_fixture(fixture, args.mode, settings)
        ok = all(c.passed for c in checks)
        failed += not ok
        rows.append((fixture, checks, ok))

    width = max(len(f"{f.number}. {f.title}") for f in fixtures)
    print(f"\n{'Fixture':<{width}}  Mode  Result  Checks")
    print(f"{'-' * width}  ----  ------  ------")
    for fixture, checks, ok in rows:
        passed = sum(c.passed for c in checks)
        print(f"{f'{fixture.number}. {fixture.title}':<{width}}  {args.mode:<4}  {'PASS' if ok else 'FAIL':<6}  {passed}/{len(checks)}")
    for fixture, checks, ok in rows:
        shown = checks if args.verbose else [c for c in checks if not c.passed]
        if shown:
            print(f"\n{fixture.number}. {fixture.title}")
            for c in shown:
                print(f"  [{'x' if c.passed else ' '}] {c.name}" + (f" - {c.detail}" if c.detail else ""))
    print(f"\n{len(fixtures) - failed}/{len(fixtures)} fixtures passed ({args.mode})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
