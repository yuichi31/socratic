"""Start learning early: the project is created after planning, each slide is saved as it is finished,
and the lecture opens once its first slides exist while the rest are still being drawn.

Offline like ``test_authoring.py``: a scripted ``MockProvider`` and a fake browser whose slides can be
held back or made to fail, so the test decides when each slide finishes.
"""

from __future__ import annotations

import asyncio
import re
import time
from contextlib import asynccontextmanager

import pytest

from sqlmodel import Session

from backend.authoring.persist import load_plan
from backend.authoring.pipeline import build_deck
from backend.authoring.render import RendererUnavailable
from backend.authoring.tracker import READY_SLIDES, GenerationTracker, contiguous_prefix
from backend.curriculum.review import cards_from_plan
from backend.db.models import SlideQualityRecord
from backend.llm.providers import MockProvider
from backend.llm.router import ModelRouter
from tests.test_authoring import FakeRenderer, _client, model
from tests.test_voice_session import _types, harness  # harness: a voice session over one two-slide project

TOTAL = 8  # PLAN in test_authoring has eight slides


@pytest.fixture
def mock():
    m = MockProvider()
    m.push(*([model] * 64))
    return m


class Controlled(FakeRenderer):
    """A fake browser. Slides from ``hold_from`` on wait for ``gate``. Slides in ``fail_at`` raise
    RendererUnavailable, and when ``fail_wait`` is set they first wait for ``fail_gate``."""

    def __init__(self, control: dict) -> None:
        super().__init__()
        self.control = control

    async def render(self, page: str):
        index = int(re.search(r'"headline": "Slide (\d+)', page).group(1)) - 1
        if index in self.control["fail_at"]:
            if self.control.get("fail_wait"):
                await self.control["fail_gate"].wait()
            raise RendererUnavailable("Chrome closed while drawing")
        if index >= self.control["hold_from"]:
            await self.control["gate"].wait()
        return await super().render(page)


def _factory(control: dict):
    @asynccontextmanager
    async def factory():
        # Events are made inside the server's event loop, which is where they are awaited.
        control.setdefault("gate", asyncio.Event())
        control.setdefault("fail_gate", asyncio.Event())
        yield Controlled(control)
    return factory


def _wait_for(client, generation_id: str, done, limit: float = 10.0) -> dict:
    deadline = time.time() + limit
    while True:
        status = client.get(f"/api/generations/{generation_id}").json()
        if done(status) or time.time() > deadline:
            return status
        time.sleep(0.01)


async def _set(event: asyncio.Event) -> None:
    event.set()


def _start(client, prompt: str = "caching") -> str:
    r = client.post("/api/projects/generate", json={"prompt": prompt, "depth": "implementation", "length": "short"})
    assert r.status_code == 202, r.text
    return r.json()["generation_id"]


# --- build_deck callbacks -----------------------------------------------------


@pytest.mark.anyio
async def test_build_deck_reports_the_plan_then_each_slide_and_starts_them_in_order(settings, mock, monkeypatch):
    import backend.authoring.pipeline as pipeline

    started, events = [], []
    real_build_slide = pipeline._build_slide

    async def spy(router, renderer, plan, index, **kwargs):
        started.append(index)
        return await real_build_slide(router, renderer, plan, index, **kwargs)

    monkeypatch.setattr(pipeline, "_build_slide", spy)

    async def on_plan(plan):
        events.append(("plan", len(plan.slides)))

    async def on_slide(plan, slide):
        events.append(("slide", slide.index))

    await build_deck(ModelRouter(settings, {"mock": mock}), FakeRenderer(), prompt="caching", length="short",
                     on_plan=on_plan, on_slide=on_slide)

    assert events[0] == ("plan", TOTAL)  # the plan comes before any slide is built or saved
    assert sorted(e[1] for e in events[1:]) == list(range(TOTAL)) and len(events) == TOTAL + 1
    assert started == list(range(TOTAL))  # readiness counts a prefix, so slides must start in order


@pytest.mark.anyio
async def test_a_failed_slide_stops_the_others_from_writing_on(settings, mock, monkeypatch):
    import backend.authoring.pipeline as pipeline

    calls = []

    async def broken(router, renderer, plan, index, **kwargs):
        calls.append(index)
        await asyncio.sleep(0)
        raise RendererUnavailable("no browser")

    monkeypatch.setattr(pipeline, "_build_slide", broken)
    with pytest.raises(RendererUnavailable):
        await build_deck(ModelRouter(settings, {"mock": mock}), FakeRenderer(), prompt="caching", length="short")
    started = len(calls)
    for _ in range(5):  # nothing is left running that could still start or write a slide
        await asyncio.sleep(0)
    assert len(calls) == started and started >= 1


# --- tracker ------------------------------------------------------------------


def test_contiguous_prefix_counts_only_leading_slides():
    assert contiguous_prefix(set()) == 0
    assert contiguous_prefix({0, 1, 2, 4}) == 3  # slide 3 is still missing, so 4 does not count yet
    assert contiguous_prefix({1, 2}) == 0


def test_a_deck_is_ready_at_three_slides_or_at_all_of_a_shorter_deck():
    tracker = GenerationTracker()
    gen = tracker.start()
    tracker.open_project(gen.generation_id, "p1")
    tracker.slide_ready(gen.generation_id, READY_SLIDES - 1, 8)
    assert not gen.ready
    tracker.slide_ready(gen.generation_id, READY_SLIDES, 8)
    assert gen.ready and gen.ready_slides == READY_SLIDES and gen.project_id == "p1" and gen.stage == "queued"

    short = tracker.start()
    tracker.slide_ready(short.generation_id, 2, 2)  # a two-slide deck is ready only when all of it is
    assert short.ready


def test_active_for_is_the_newest_unfinished_deck_of_the_project():
    tracker = GenerationTracker()
    old, new, other = tracker.start(), tracker.start(), tracker.start(kind="slide")
    for gen in (old, new, other):
        tracker.open_project(gen.generation_id, "p1")
    tracker.start()  # no project yet: never matches
    old.started_at, new.started_at = 1.0, 2.0
    assert tracker.active_for("p1") is new
    tracker.finish(new.generation_id, "p1")
    assert tracker.active_for("p1") is old
    tracker.fail(old.generation_id, "1 of 2 slides were built")
    assert tracker.active_for("p1") is None
    assert tracker.failed_for("p1") is old and "1 of 2" in tracker.failed_for("p1").error


# --- API: the lecture opens early ----------------------------------------------


def test_lecture_opens_when_its_first_slides_are_saved_and_the_rest_follow(settings, mock):
    control = {"hold_from": 3, "fail_at": set(), "fail_wait": False}  # slides 3 onward wait for the gate
    svc, client = _client(settings, mock, _factory(control))
    with client:
        gid = _start(client)
        status = _wait_for(client, gid, lambda s: s["ready"])
        assert status["ready"] and status["stage"] == "writing" and status["kind"] == "deck"
        assert status["ready_slides"] == READY_SLIDES and status["project_id"]
        pid = status["project_id"]

        detail = client.get(f"/api/projects/{pid}").json()
        assert [s["index"] for s in detail["slides"]] == [0, 1, 2]
        assert detail["total_slides"] == TOTAL and detail["pending_slides"] == list(range(3, TOTAL))
        assert detail["building"] == {"generation_id": gid, "ready_slides": 3, "total": TOTAL, "stage": "writing"}
        assert detail["syllabus"] and detail["brief"]  # the plan's course is already in place
        assert detail["build_error"] is None
        summary = next(p for p in client.get("/api/projects").json() if p["project_id"] == pid)
        assert summary["building_ready"] == 3 and summary["building_total"] == TOTAL
        assert client.get(f"/api/projects/{pid}/slides/0.png").status_code == 200
        assert client.get(f"/api/projects/{pid}/slides/3.png").status_code == 404  # not drawn yet

        client.portal.call(_set, control["gate"])
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "done" and status["project_id"] == pid

        detail = client.get(f"/api/projects/{pid}").json()
        assert detail["pending_slides"] == [] and detail["building"] is None
        assert [s["index"] for s in detail["slides"]] == list(range(TOTAL))
        assert client.get(f"/api/projects/{pid}/export/deck.pdf").content.startswith(b"%PDF")
        project = svc.state.get_project("local", pid)
        expected = cards_from_plan(pid, load_plan(svc.storage, "local", pid), project.syllabus)
        assert expected and len(svc.reviews.all_for_project("local", pid)) == len(expected)  # created once


# --- API: a failure after the lecture opened -----------------------------------


def test_failure_after_ready_keeps_the_lecture_and_redo_fills_the_gap(settings, mock):
    control = {"hold_from": TOTAL, "fail_at": {5}, "fail_wait": True}  # slide 6 fails once the lecture has opened
    svc, client = _client(settings, mock, _factory(control))
    with client:
        gid = _start(client)
        status = _wait_for(client, gid, lambda s: s["ready"])
        pid = status["project_id"]
        client.portal.call(_set, control["fail_gate"])
        client.portal.call(svc.generations.wait_all)

        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "failed" and status["project_id"] == pid and status["ready"]
        assert "Redo" in status["error"] and "Chrome closed" in status["error"]

        detail = client.get(f"/api/projects/{pid}").json()
        saved = [s["index"] for s in detail["slides"]]
        assert {0, 1, 2} <= set(saved) and 5 not in saved
        assert 5 in detail["pending_slides"]  # the slide that failed; the others that finished are kept
        assert sorted(saved + detail["pending_slides"]) == list(range(TOTAL))
        assert detail["build_error"] and "Redo" in detail["build_error"] and detail["building"] is None
        assert client.get(f"/api/projects/{pid}/export/deck.pdf").content.startswith(b"%PDF")

        control["fail_at"] = set()  # the browser works again; redo the slide that was never saved
        r = client.post(f"/api/projects/{pid}/slides/5/redo", json={"request": ""})
        assert r.status_code == 202, r.text
        client.portal.call(svc.generations.wait_all)
        assert client.get(f"/api/generations/{r.json()['generation_id']}").json()["stage"] == "done"
        assert svc.slides.get("local", pid, 5) is not None
        assert 5 not in client.get(f"/api/projects/{pid}").json()["pending_slides"]


def test_redo_of_a_slide_that_never_built_has_no_problems_to_avoid(settings, mock):
    control = {"hold_from": TOTAL, "fail_at": {5}, "fail_wait": True}
    svc, client = _client(settings, mock, _factory(control))
    with client:
        gid = _start(client)
        pid = _wait_for(client, gid, lambda s: s["ready"])["project_id"]
        client.portal.call(_set, control["fail_gate"])
        client.portal.call(svc.generations.wait_all)
        assert svc.slides.get("local", pid, 5) is None  # no slide row, and no quality row either
        with Session(svc.engine) as db:
            assert db.get(SlideQualityRecord, ("local", pid, 5)) is None

        control["fail_at"], control["fail_wait"] = set(), False
        r = client.post(f"/api/projects/{pid}/slides/5/redo", json={"request": "simpler"})
        assert r.status_code == 202, r.text  # not a 404: the index is in range even without a row
        client.portal.call(svc.generations.wait_all)
        assert client.get(f"/api/generations/{r.json()['generation_id']}").json()["stage"] == "done"
        assert svc.slides.get("local", pid, 5) is not None
        with Session(svc.engine) as db:
            row = db.get(SlideQualityRecord, ("local", pid, 5))
            assert row is not None and row.data["attempts"] >= 1


def test_redo_rejects_an_index_outside_the_deck(settings, mock):
    control = {"hold_from": TOTAL, "fail_at": set(), "fail_wait": False}
    svc, client = _client(settings, mock, _factory(control))
    with client:
        gid = _start(client)
        pid = _wait_for(client, gid, lambda s: s["ready"])["project_id"]
        client.portal.call(_set, control["gate"])
        client.portal.call(svc.generations.wait_all)
        assert client.post(f"/api/projects/{pid}/slides/{TOTAL}/redo", json={}).status_code == 404
        assert client.post(f"/api/projects/{pid}/slides/-1/redo", json={}).status_code == 404


# --- API: a failure before any slide --------------------------------------------


def test_failure_before_any_slide_cleans_the_project_up(settings, mock):
    control = {"hold_from": TOTAL, "fail_at": set(range(TOTAL)), "fail_wait": False}  # every slide fails at once
    svc, client = _client(settings, mock, _factory(control))
    with client:
        gid = _start(client)
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "failed" and "Chrome closed" in status["error"]
        assert status["project_id"] is None and status["ready"] is False
        assert client.get("/api/projects").json() == []


# --- the voice session ----------------------------------------------------------


@pytest.mark.anyio
async def test_narrating_a_slide_that_is_not_drawn_yet_starts_no_turn(harness):
    voice, mock, _, tts, sent, svc = harness
    svc.state.update_project("local", "deck", lambda p: setattr(p, "total_slides", 3))  # slide 3 is not saved
    requests_before = len(mock.requests)

    await voice.on_slide(2, narrate=True)

    errors = [m for m in sent if m.type == "error"]
    assert errors and errors[-1].message == "Slide 3 is still being drawn; I'll teach it when it's ready."
    assert errors[-1].fatal is False
    assert len(mock.requests) == requests_before  # no narration turn was started
    assert voice.session.current_slide_index == 2
    assert "state" in _types(sent)
