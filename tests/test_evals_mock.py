"""The mock eval suite also runs under pytest, one test per fixture."""

import pytest

from backend.config import Settings
from evals.fixtures import ALL_FIXTURES
from evals.harness import make_whiteboard_png
from evals.run_evals import main, run_fixture


@pytest.mark.parametrize("fixture", ALL_FIXTURES, ids=lambda f: f.name)
def test_mock_fixture(fixture):
    checks = run_fixture(fixture, "mock", Settings(_env_file=None))
    failed = [f"{c.name}: {c.detail}" for c in checks if not c.passed]
    assert checks and not failed, failed


def test_runner_exit_code_and_table(capsys):
    assert main(["--mode", "mock"]) == 0
    out = capsys.readouterr().out
    n = len(ALL_FIXTURES)
    assert f"{n}/{n} fixtures passed (mock)" in out


def test_whiteboard_fixture_png():
    from io import BytesIO

    from PIL import Image

    img = Image.open(BytesIO(make_whiteboard_png()))
    assert img.format == "PNG" and img.size == (1000, 500)


@pytest.mark.parametrize("fixture", ALL_FIXTURES, ids=lambda f: f.name)
def test_live_checks_are_wired(fixture):
    """Exercise each fixture's live path offline: scripted tutor + scripted judge verdict."""
    from backend.llm.providers.mock import reply
    from evals.harness import build_context

    settings = Settings(_env_file=None, model_profile="expensive", deep_grader_model="mock-grader")
    script = fixture.mock_script()
    ctx = build_context("mock", settings, script)
    ctx.mode = "live"
    fixture.run(ctx)
    ctx.mock.script = [reply('{"pass": true, "reason": "scripted"}')]
    checks = fixture.live_checks(ctx)
    judge_checks = [c for c in checks if c.name == "judge: rubric"]
    assert len(judge_checks) == 1 and judge_checks[0].passed
    grader_req = ctx.mock.requests[-1]
    assert grader_req.model == "mock-grader" and grader_req.response_schema is not None
    assert fixture.rubric.splitlines()[0][:40] in grader_req.messages[0].text


def test_mutant_anchors_still_exist():
    """evals/mutants.py patches exact source text; fail here if a refactor moved it."""
    from evals.mutants import MUTANTS, ROOT

    for m in MUTANTS:
        assert (ROOT / m.path).read_text(encoding="utf-8").count(m.old) == 1, f"{m.name}: update its anchor"
