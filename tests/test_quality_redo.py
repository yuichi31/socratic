"""Per-slide quality records, the fresh attempt after repair, the saved plan, and "Redo this slide".

Offline like ``test_authoring.py``: the model is a ``MockProvider`` (scripted replies, consumed in
order, one per request) and the browser is a fake whose issues are decided by the page's content.
"""

from __future__ import annotations

import json
from contextlib import asynccontextmanager

import pytest
from sqlmodel import Session, select

from backend.authoring.author import author_prompt
from backend.authoring.persist import html_key, load_plan, plan_key, save_deck
from backend.authoring.pipeline import build_deck, build_one_slide
from backend.authoring.plan import LecturePlan
from backend.authoring.quality import SlideQuality, deck_summary
from backend.authoring.render import Anchor, RenderResult
from backend.authoring.slide_build import MAX_AUTHOR_CALLS, _build_slide
from backend.db.models import ProjectRecord, SlideQualityRecord
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart
from tests.test_authoring import PLAN, _client, _png, model

BAD_ISSUE = "text runs past the right edge"


class ScriptedRenderer:
    """Pages containing BAD get one measured issue; each page's PNG depends on the page's length."""

    def __init__(self) -> None:
        self.pages: list[str] = []

    async def render(self, page: str) -> RenderResult:
        self.pages.append(page)
        issues = [BAD_ISSUE] if "BAD" in page else []
        return RenderResult(_png((len(page) % 256, 0, 0)), text="slide text", issues=issues, coverage=0.5,
                            anchors=[Anchor("claim", (100, 50, 900, 120))])


def _scripted_factory():
    @asynccontextmanager
    async def factory():
        yield ScriptedRenderer()
    return factory


def _html(body: str):
    return reply(json.dumps({"html": body}))


def _review(passed: bool, problems=()):
    return reply(json.dumps({"pass": passed, "problems": list(problems), "fix": "" if passed else "tighten it"}))


def _author_requests(mock: MockProvider):
    return [r for r in mock.requests if r.model == "mock-teacher"]


def _plan() -> LecturePlan:
    return LecturePlan.model_validate(PLAN)


def _router(settings, mock: MockProvider) -> ModelRouter:
    return ModelRouter(settings, {"mock": mock})


# --- the per-slide build ------------------------------------------------------


@pytest.mark.anyio
async def test_clean_first_pass_needs_no_repair(settings):
    mock = MockProvider()
    mock.push(_html("<div>clean</div>"), _review(True))
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    assert len(mock.requests) == 2 and len(_author_requests(mock)) == 1
    q = slide.quality
    assert q.index == 0 and q.attempts == 1
    assert q.clean_first_pass and q.clean_final
    assert not (q.repaired or q.fresh_attempt or q.fallback)
    assert q.first_issues == [] and q.final_issues == [] and q.review_problems == []
    assert q.coverage == 0.5 and q.seconds >= 0
    assert "clean" in slide.html and not slide.repaired and slide.problems == []


@pytest.mark.anyio
async def test_measured_issue_repaired_then_no_fresh_attempt(settings):
    mock = MockProvider()
    mock.push(_html("<div>BAD first</div>"), _review(True), _html("<div>fixed</div>"), _review(True))
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    assert len(_author_requests(mock)) == 2  # author, then repair: no fresh composition
    assert any(isinstance(p, ImagePart) for m in _author_requests(mock)[1].messages for p in m.parts)
    q = slide.quality
    assert q.repaired and not q.fresh_attempt
    assert q.first_issues == [BAD_ISSUE] and q.final_issues == []
    assert not q.clean_first_pass and q.clean_final and q.attempts == 2
    assert slide.repaired and "fixed" in slide.html and slide.problems == [BAD_ISSUE]


@pytest.mark.anyio
async def test_review_only_problem_is_repaired_and_recorded(settings):
    mock = MockProvider()
    mock.push(_html("<div>first</div>"), _review(False, ["arrow points at nothing"]),
              _html("<div>second</div>"), _review(True))
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    q = slide.quality
    assert q.first_issues == [] and q.review_problems == ["arrow points at nothing"]
    assert q.repaired and not q.fresh_attempt and not q.clean_first_pass and q.clean_final


@pytest.mark.anyio
async def test_repair_still_bad_triggers_fresh_composition_and_best_is_shipped(settings):
    mock = MockProvider()
    mock.push(
        _html("<div>BAD first</div>"), _review(True),
        _html("<div>BAD repaired</div>"), _review(True),
        _html("<div>fresh layout</div>"), _review(True),
    )
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    author_calls = _author_requests(mock)
    assert len(author_calls) == 3
    fresh_prompt = author_calls[2].messages[0].text
    assert "DIFFERENT composition" in fresh_prompt and BAD_ISSUE in fresh_prompt
    assert "DIFFERENT composition" not in author_calls[0].messages[0].text
    assert "fresh layout" in slide.html and not slide.repaired  # the fresh version measured clean
    q = slide.quality
    assert q.fresh_attempt and not q.repaired and q.attempts == 3 and q.clean_final
    assert q.first_issues == [BAD_ISSUE] and q.final_issues == []


@pytest.mark.anyio
async def test_best_version_wins_even_when_it_is_not_the_latest(settings):
    mock = MockProvider()
    mock.push(
        _html("<div>BAD first</div>"), _review(True),
        _html("<div>BAD repaired</div>"), _review(True),
        _html("<div>BAD fresh</div>"), _review(False, ["label collides", "arrow misses", "text too small"]),
    )
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    # measured issues tie for the first and repaired versions (one each, no review problems); the fresh one has
    # three review problems, so the repaired version (the later of the two) is shipped
    assert "BAD repaired" in slide.html and slide.repaired
    q = slide.quality
    assert q.fresh_attempt and q.repaired
    assert q.review_problems == ["label collides", "arrow misses", "text too small"]
    assert not q.clean_final


@pytest.mark.anyio
async def test_never_more_than_three_author_calls_per_slide(settings):
    mock = MockProvider()
    script = [_html("<div>BAD one</div>"), _review(True), _html("<div>BAD two</div>"), _review(True),
              _html("<div>BAD three</div>"), _review(True)]
    mock.push(*script)
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    assert len(mock.requests) == 6 and mock.script == []  # no fourth author call was even attempted
    assert slide.quality.attempts == MAX_AUTHOR_CALLS == 3


@pytest.mark.anyio
async def test_unusable_author_output_is_retried_and_counts_toward_the_budget(settings):
    mock = MockProvider()
    # generate_json asks twice for one author call, so one unusable author attempt costs two requests
    mock.push(reply("not json"), reply("still not json"), _html("<div>BAD v1</div>"), _review(True),
              _html("<div>BAD repaired</div>"), _review(True))
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0)

    assert slide.quality.attempts == 3 and not slide.quality.fresh_attempt
    assert len(_author_requests(mock)) == 4  # 2 for the unusable call, then the author and the repair
    assert not any("DIFFERENT composition" in r.messages[0].text for r in mock.requests)


@pytest.mark.anyio
async def test_author_failure_ships_the_fallback_card(settings):
    mock = MockProvider()
    mock.push(reply("not json"), reply("still not json"), reply("not json"), reply("still not json"))
    slide = await _build_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 1)

    assert slide.quality.fallback and slide.quality.attempts == 2
    assert not slide.quality.clean_final and not slide.quality.clean_first_pass
    assert any("author failed" in p for p in slide.problems)
    assert _plan().slides[1].headline in slide.html  # the planned card, not a model reply


@pytest.mark.anyio
async def test_build_one_slide_passes_the_avoid_list_and_the_student_request(settings):
    mock = MockProvider()
    mock.push(_html("<div>simpler</div>"), _review(True))
    slide = await build_one_slide(_router(settings, mock), ScriptedRenderer(), _plan(), 0,
                                  avoid=["labels overlap"], request="  simpler  ")

    prompt = _author_requests(mock)[0].messages[0].text
    assert "A previous version of this slide failed review: labels overlap" in prompt
    assert "DIFFERENT composition" in prompt and "The student asked: simpler" in prompt
    assert "simpler" in slide.html


def test_author_prompt_only_adds_the_new_sections_when_given():
    plan = _plan()
    plain = author_prompt(plan, 0)
    assert "DIFFERENT composition" not in plain and "The student asked" not in plain
    assert plain.rstrip().endswith('Return JSON: {"html": "<the slide fragment>"}.')
    assert "The student asked: use a different example" in author_prompt(plan, 0, request="use a different example ")


# --- quality math -------------------------------------------------------------


def test_deck_summary_math():
    qualities = [
        SlideQuality(index=0, clean_first_pass=True, clean_final=True, coverage=0.5, seconds=2.0),
        SlideQuality(index=1, repaired=True, clean_final=True, coverage=0.7, seconds=4.0),
        SlideQuality(index=2, fresh_attempt=True, fallback=True, coverage=0.3, seconds=6.0),
        SlideQuality(index=3, coverage=0.9, seconds=8.0),
    ]
    summary = deck_summary(qualities)
    assert summary["slides"] == 4
    assert summary["clean_first_pass_rate"] == 0.25 and summary["clean_final_rate"] == 0.5
    assert summary["repaired"] == 1 and summary["fresh_attempts"] == 1 and summary["fallbacks"] == 1
    assert summary["mean_coverage"] == pytest.approx(0.6) and summary["mean_seconds"] == 5.0


def test_deck_summary_of_nothing_is_all_zero():
    assert deck_summary([]) == {
        "slides": 0, "clean_first_pass_rate": 0.0, "clean_final_rate": 0.0, "repaired": 0,
        "fresh_attempts": 0, "fallbacks": 0, "computed": 0, "mean_coverage": 0.0, "mean_seconds": 0.0,
    }


# --- saving -------------------------------------------------------------------


@pytest.mark.anyio
async def test_save_deck_writes_plan_and_quality_rows_and_load_plan_round_trips(settings, engine, storage):
    mock = MockProvider()
    mock.push(*([model] * 64))
    deck = await build_deck(_router(settings, mock), ScriptedRenderer(), prompt="caching", length="short")

    with Session(engine) as db:
        save_deck("local", "pid-q", deck, storage, db, generation_id="gen_one")
        db.commit()

    assert storage.exists(plan_key("local", "pid-q"))
    loaded = load_plan(storage, "local", "pid-q")
    assert loaded is not None and loaded.model_dump() == deck.plan.model_dump()
    assert load_plan(storage, "local", "missing") is None

    with Session(engine) as db:
        rows = db.exec(select(SlideQualityRecord).where(
            SlideQualityRecord.project_id == "pid-q").order_by(SlideQualityRecord.slide_index)).all()
    assert [r.slide_index for r in rows] == list(range(len(deck.slides)))
    assert all(r.generation_id == "gen_one" and r.created_at for r in rows)
    assert rows[2].data == deck.slides[2].quality.to_dict()

    with Session(engine) as db:
        save_deck("local", "pid-q", deck, storage, db)  # saving again replaces the rows, not adds to them
        db.commit()
        again = db.exec(select(SlideQualityRecord).where(SlideQualityRecord.project_id == "pid-q")).all()
    assert len(again) == len(deck.slides) and all(r.generation_id is None for r in again)


# --- API ----------------------------------------------------------------------


def _generate(client, svc, mock) -> str:
    mock.push(*([model] * 64))
    gid = client.post("/api/projects/generate", json={"prompt": "caching", "depth": "implementation",
                                                       "length": "short"}).json()["generation_id"]
    client.portal.call(svc.generations.wait_all)
    status = client.get(f"/api/generations/{gid}").json()
    assert status["stage"] == "done", status
    return status["project_id"]


def test_quality_endpoint_reports_the_saved_deck(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        body = client.get(f"/api/projects/{pid}/quality").json()

    assert len(body["slides"]) == 8 and [s["index"] for s in body["slides"]] == list(range(8))
    summary = body["summary"]
    assert summary["slides"] == 8 and summary["repaired"] == 1 and summary["fresh_attempts"] == 0
    assert summary["clean_first_pass_rate"] == pytest.approx(7 / 8) and summary["clean_final_rate"] == 1.0
    assert body["slides"][2]["repaired"] and body["slides"][2]["first_issues"] == [BAD_ISSUE]


def test_quality_endpoint_is_empty_for_uploads_and_unknown_projects(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    svc.state.create_project("upload-1", "local", title="An upload")
    with client:
        upload = client.get("/api/projects/upload-1/quality").json()
        assert upload == {"summary": deck_summary([]), "slides": []}
        assert client.get("/api/projects/nope/quality").status_code == 404


def _redo(client, pid, index, request_text=""):
    return client.post(f"/api/projects/{pid}/slides/{index}/redo", json={"request": request_text})


def test_redo_replaces_the_slide_and_its_quality_row(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        before_png = svc.slides.png(svc.slides.get("local", pid, 5))
        other_html = client.get(f"/api/projects/{pid}/slides/0.html").text

        with Session(svc.engine) as db:  # the slide's last known problems, which the new version must avoid
            row = db.get(SlideQualityRecord, ("local", pid, 5))
            row.data = {**row.data, "final_issues": [BAD_ISSUE], "review_problems": ["label collides"]}
            db.add(row)
            db.commit()

        mock.script[:] = [
            lambda req: reply("No numbers to compute here."),  # slide 6 is a worked example: its numbers come first
            lambda req: reply(json.dumps({"html": "<div data-anchor='claim'><h1>Redrawn with a new example "
                                                  "for the student</h1></div>"})),
            model,  # the review of the redrawn slide
        ]
        r = _redo(client, pid, 5, "simpler")
        assert r.status_code == 202, r.text
        gid = r.json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "done" and status["project_id"] == pid, status

        author = [q for q in mock.requests if "The student asked" in q.messages[0].text]
        assert len(author) == 1 and "The student asked: simpler" in author[0].messages[0].text
        prompt = author[0].messages[0].text
        assert "A previous version of this slide failed review: text runs past the right edge; label collides" in prompt
        assert "DIFFERENT composition" in prompt

        after = svc.slides.get("local", pid, 5)
        assert "Redrawn with a new example" in svc.storage.load_bytes(html_key("local", pid, 5)).decode("utf-8")
        assert svc.slides.png(after) != before_png
        assert after.teaching_notes.startswith("Role: worked example.")
        assert client.get(f"/api/projects/{pid}/slides/0.html").text == other_html

        with Session(svc.engine) as db:
            row = db.get(SlideQualityRecord, ("local", pid, 5))
            assert row.generation_id == gid and row.data["attempts"] == 1 and row.data["final_issues"] == []
        assert client.get(f"/api/projects/{pid}/export/deck.pdf").content.startswith(b"%PDF")


def test_redo_without_a_saved_plan_is_a_conflict(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        svc.storage.delete(plan_key("local", pid))  # a deck built before plans were kept
        r = _redo(client, pid, 1)
    assert r.status_code == 409 and "Redo works for lectures built after this update" in r.json()["detail"]


def test_redo_checks_project_and_slide_before_anything_else(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        assert _redo(client, "nope", 0).status_code == 404
        assert _redo(client, pid, 99).status_code == 404
        assert _redo(client, pid, -1).status_code == 404
        assert _redo(client, pid, 0, "x" * 501).status_code == 422


def test_redo_needs_a_browser(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
    no_browser = settings.model_copy(update={"slide_browser": "/nonexistent/chrome"})
    _, client = _client(no_browser, mock, None)
    with client:
        r = _redo(client, pid, 1)
    assert r.status_code == 503 and "Chrome or Edge" in r.json()["detail"]


def test_deleting_a_project_removes_its_plan_and_quality_rows(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        assert client.delete(f"/api/projects/{pid}").status_code == 204
    assert not svc.storage.exists(plan_key("local", pid))
    with Session(svc.engine) as db:
        assert db.get(ProjectRecord, ("local", pid)) is None
        assert db.exec(select(SlideQualityRecord).where(SlideQualityRecord.project_id == pid)).all() == []
