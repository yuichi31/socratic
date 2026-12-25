"""Tests for professor-led Auto-Flip / go_to_slide, per-slide bullet notes, and manual vs auto notes_mode."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi.testclient import TestClient
import pytest

from backend.agents.teacher import SlideChangeEvent, TeacherAgent, TurnDone
from backend.api.app import create_app
from backend.curriculum.progress import merge_slide_notes, set_notes_mode, set_slide_notes
from backend.db.engine import init_db, make_engine
from backend.jobs.registry import Job, JobContext, JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SyllabusNode
from backend.voice.session import VoiceSession
from backend.workers.scribe import NOTES_EVERY_TURNS, write_notes
from tests.fakes import FakeSTT, FakeTTS, upload_project

pytestmark = pytest.mark.anyio


def _json_reply(**obj: Any):
    return reply(json.dumps(obj))


def test_additive_migration_for_legacy_projects_table(tmp_path):
    db_file = tmp_path / "legacy.db"
    con = sqlite3.connect(str(db_file))
    con.execute(
        """
        CREATE TABLE projects (
            user_id VARCHAR NOT NULL,
            project_id VARCHAR NOT NULL,
            title VARCHAR NOT NULL,
            deck_asset_key VARCHAR,
            total_slides INTEGER NOT NULL,
            last_slide_index INTEGER NOT NULL,
            target_depth VARCHAR,
            syllabus JSON NOT NULL,
            misconceptions JSON NOT NULL,
            notes_markdown TEXT NOT NULL,
            citations JSON NOT NULL,
            diagrams JSON DEFAULT '[]' NOT NULL,
            assignments JSON NOT NULL,
            rolling_summary TEXT NOT NULL,
            baseline TEXT DEFAULT '' NOT NULL,
            PRIMARY KEY (user_id, project_id)
        )
        """
    )
    con.execute(
        """
        INSERT INTO projects VALUES (
            'local', 'old-deck', 'Old Deck', NULL, 2, 0, NULL,
            '[]', '[]', '', '[]', '[]', '[]', '', ''
        )
        """
    )
    con.commit()
    con.close()

    engine = make_engine(f"sqlite:///{db_file}")
    init_db(engine)

    from backend.state import StateManager

    mgr = StateManager(engine)
    loaded = mgr.get_project("local", "old-deck")
    assert loaded.slide_notes == {}
    assert loaded.notes_mode == "auto"


def test_slide_notes_and_notes_mode_rules():
    project = ProjectState(project_id="p1", title="Linear Algebra")
    cleaned = set_slide_notes(project, 0, ["- Basis vectors span the space.", "  Rank = dim(col space)  ", "   "])
    assert cleaned == ["Basis vectors span the space.", "Rank = dim(col space)"]
    assert project.slide_notes["0"] == cleaned

    # Merging skips duplicates ignoring case and trailing punctuation, keeps existing manual bullets
    added = merge_slide_notes(
        project,
        0,
        ["basis vectors span the space", "Nullspace is orthogonal to row space."],
    )
    assert added == 1
    assert project.slide_notes["0"] == [
        "Basis vectors span the space.",
        "Rank = dim(col space)",
        "Nullspace is orthogonal to row space.",
    ]

    assert set_notes_mode(project, "manual") == "manual"
    assert project.notes_mode == "manual"
    # Clearing bullets drops the empty key cleanly
    assert set_slide_notes(project, 0, []) == []
    assert "0" not in project.slide_notes


def test_slide_notes_and_settings_rest_endpoints(settings):
    mock = MockProvider()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(svc)) as client:
        pid = upload_project(client, ["Sec 1: Idea A", "Sec 2: Idea B"], "Topic.pdf")

        r = client.put(f"/api/projects/{pid}/slides/0/notes", json={"bullets": ["- Bullet one", "Bullet two"]})
        assert r.status_code == 200
        body = r.json()
        assert body["slide_index"] == 0
        assert body["bullets"] == ["Bullet one", "Bullet two"]

        bad = client.put(f"/api/projects/{pid}/slides/99/notes", json={"bullets": ["oops"]})
        assert bad.status_code == 404

        r2 = client.put(f"/api/projects/{pid}/notes/settings", json={"notes_mode": "manual"})
        assert r2.status_code == 200
        assert r2.json()["notes_mode"] == "manual"

        detail = client.get(f"/api/projects/{pid}").json()
        assert detail["notes_mode"] == "manual"
        assert detail["slide_notes"] == {"0": ["Bullet one", "Bullet two"]}


async def test_manual_notes_mode_skips_scribe_and_auto_writes_slide_notes(settings):
    mock = MockProvider()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    svc.state.create_project(
        "deck",
        title="Networks",
        total_slides=4,
        syllabus=[
            SyllabusNode(chapter_id="ch_1", title="TCP", slide_range=(0, 1)),
            SyllabusNode(chapter_id="ch_2", title="TLS", slide_range=(2, 3)),
        ],
    )

    sent: list[Any] = []

    async def capture(msg):
        sent.append(msg)

    # 1. Start in manual mode: 4 turns + chapter jump + close must run ZERO scribe_notes jobs
    svc.state.update_project("local", "deck", lambda p: set_notes_mode(p, "manual"))
    vs_manual = VoiceSession.start(svc, "deck", capture)
    for i in range(NOTES_EVERY_TURNS):
        mock.push(reply(f"Answer {i}."))
        await vs_manual.on_text(f"Question {i}")
        await vs_manual._task  # type: ignore[misc]
    # Chapter jump would normally trigger _take_notes
    await vs_manual.on_slide(2, narrate=False)
    # Close would normally call write_notes + summarize_session (only 1 mock response needed for summarize_session)
    mock.push(_json_reply(summary="Discussed TCP and TLS manually."))
    await vs_manual.close()

    # Every call except summary was a teacher turn — zero scribe_notes calls
    assert len(mock.requests) == NOTES_EVERY_TURNS + 1
    assert not any(getattr(m, "kind", None) == "scribe_notes" for m in sent)

    # Defense in depth: direct write_notes worker also skips in manual mode
    job_manual = Job(
        job_id="j_man",
        kind="scribe_notes",
        session_id="s1",
        payload={"chapter_id": "ch_1", "slide_index": 0, "transcript": "Student: x\nTutor: y"},
    )
    res_manual = await write_notes(job_manual, JobContext(session=vs_manual.session, services=svc))
    assert res_manual["added"] == 0 and "manual" in res_manual["summary"]

    # 2. Switch to auto mode via WS on_preferences, then run write_notes with slide_index=1
    await vs_manual.on_preferences(notes_mode="auto", auto_flip=True)
    assert vs_manual._auto_flip is True
    assert svc.state.get_project("local", "deck").notes_mode == "auto"

    mock.push(_json_reply(bullets=["SYN-ACK completes the 3-way handshake.", "Sequence numbers track bytes."]))
    job_auto = Job(
        job_id="j_auto",
        kind="scribe_notes",
        session_id="s1",
        payload={"chapter_id": "ch_1", "slide_index": 1, "transcript": "Student: why 3 steps?\nTutor: SYN-ACK."},
    )
    res_auto = await write_notes(job_auto, JobContext(session=vs_manual.session, services=svc))
    assert res_auto["added"] == 2
    updated = svc.state.get_project("local", "deck")
    assert updated.slide_notes["1"] == ["SYN-ACK completes the 3-way handshake.", "Sequence numbers track bytes."]
    assert "SYN-ACK completes the 3-way handshake." in updated.notes_markdown


async def test_go_to_slide_tool_and_ws_state_sync(settings):
    mock = MockProvider()
    mock.push(
        tool_call("go_to_slide", slide_index=2, reason="Moving to TLS handshake"),
        reply("Now let's look at slide 3 where the TLS handshake starts."),
    )
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    svc.state.create_project(
        "deck",
        title="Networks",
        total_slides=4,
        syllabus=[
            SyllabusNode(chapter_id="ch_1", title="TCP", slide_range=(0, 1)),
            SyllabusNode(chapter_id="ch_2", title="TLS", slide_range=(2, 3)),
        ],
    )

    # 1. TeacherAgent emits SlideChangeEvent directly
    project = svc.state.get_project("local", "deck")
    session = svc.state.start_session("local", "deck")
    agent = TeacherAgent(svc.router, JobRegistry(), state_manager=svc.state)
    events = [ev async for ev in agent.stream_turn(project, session, "Next slide please", None)]
    assert any(isinstance(ev, SlideChangeEvent) and ev.slide_index == 2 for ev in events)
    assert isinstance(events[-1], TurnDone)
    assert session.current_slide_index == 2 and session.active_chapter_id == "ch_2"
    assert svc.state.get_project("local", "deck").last_slide_index == 2

    # 2. VoiceSession forwards StateUpdate + WS client receives SlideChange & SetPreferences cleanly
    with TestClient(create_app(svc)) as client:
        with client.websocket_connect("/api/session?project_id=deck") as ws:
            hello = ws.receive_json()
            assert hello["type"] == "session" and hello["notes_mode"] == "auto" and hello["slide_index"] == 2

            ws.send_json({"type": "preferences", "auto_flip": True, "notes_mode": "manual"})
            ws.send_json({"type": "slide", "index": 0, "narrate": False})
            state_msg = ws.receive_json()
            assert state_msg["type"] == "state" and state_msg["slide_index"] == 0

        assert svc.state.get_project("local", "deck").notes_mode == "manual"


def test_the_scribe_does_not_write_the_same_note_in_other_words():
    """All seven were really written under one slide, over five sittings."""
    project = ProjectState(project_id="p")
    said = ["Bond prices move inversely to market rates to maintain competitive yields.",
            "Watch out: Bond prices are not fixed at par; they adjust whenever market rates change.",
            "Holding to maturity shields your total return from temporary market price fluctuations.",
            "Watch out: Do not assume bond prices remain fixed at par when market interest rates fluctuate.",
            "Holding to maturity guarantees your original payout regardless of temporary market price fluctuations.",
            "Falling market prices reflect discounted future payouts, not issuer financial distress or bankruptcy.",
            "Watch out: Bond prices do not stay at $1,000; they move to match market yields."]
    for note in said:
        merge_slide_notes(project, 0, [note])
    kept = project.slide_notes["0"]
    assert len(kept) <= 4 and said[0] in kept and said[2] in kept and said[5] in kept
    assert merge_slide_notes(project, 0, ["Duration tells how many percent a price falls for one point."]) == 1
    merge_slide_notes(project, 1, [f"{w} is a different thing entirely" for w in ("Coupon", "Maturity", "Convexity", "Default", "Reinvestment", "Liquidity", "Inflation", "Seniority")])
    assert len(project.slide_notes["1"]) <= 6
