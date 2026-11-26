import pytest
from sqlmodel import Session

from backend.db import ProjectRecord
from backend.llm.schemas import CanonicalMessage, TextPart, ToolCallPart
from backend.state import (
    INTERRUPTED_MARKER,
    Misconception,
    ProjectNotFound,
    SessionState,
    SyllabusNode,
    TutorMode,
)


def _project(manager, **kw):
    return manager.create_project(
        "proj_1",
        title="LLM Inference",
        syllabus=[SyllabusNode(chapter_id="ch_1", title="KV cache", slide_range=(0, 9))],
        **kw,
    )


def test_create_get_save_round_trip(manager):
    created = _project(manager)
    loaded = manager.get_project("local", "proj_1")
    assert loaded == created
    loaded.misconceptions.append(
        Misconception(id="m1", chapter_id="ch_1", concept="KV", description="quadratic")
    )
    loaded.notes_markdown = "## notes"
    manager.save_project(loaded)
    again = manager.get_project("local", "proj_1")
    assert again.misconceptions[0].description == "quadratic"
    assert again.notes_markdown == "## notes"
    assert again.syllabus[0].slide_range == (0, 9)


def test_projects_are_isolated_by_user(manager):
    manager.create_project("p", user_id="alice")
    manager.create_project("p", user_id="bob", title="bob's")
    assert manager.get_project("bob", "p").title == "bob's"
    with pytest.raises(ProjectNotFound):
        manager.get_project("local", "p")


def test_duplicate_project_rejected(manager):
    _project(manager)
    with pytest.raises(ValueError):
        _project(manager)


def test_every_table_has_user_id():
    from sqlmodel import SQLModel

    for table in SQLModel.metadata.tables.values():
        assert "user_id" in table.columns, table.name
        assert table.columns["user_id"].default.arg == "local"


def test_start_session_new_and_resuming(manager):
    project = _project(manager, last_slide_index=4)
    s1 = manager.start_session("local", "proj_1")
    assert s1.mode == TutorMode.CALIBRATE
    assert s1.current_slide_index == 4
    assert s1.probe_attempts == 0
    assert s1.active_chapter_id == "ch_1"
    assert s1.session_id in manager.sessions

    project.rolling_summary = "covered prefill"
    manager.save_project(project)
    s2 = manager.start_session("local", "proj_1")
    assert s2.mode == TutorMode.EXPLAIN
    assert s2.session_id != s1.session_id


def _session_with_reply(manager) -> SessionState:
    _project(manager)
    s = manager.start_session("local", "proj_1")
    s.recent_turns = [
        CanonicalMessage(role="user", parts=[TextPart(text="explain decode")], turn_id="t1"),
        CanonicalMessage(
            role="assistant",
            turn_id="t1",
            parts=[
                TextPart(text="Decode is memory bound because each step reloads weights. Also ..."),
                ToolCallPart(id="c1", name="draw_diagram", arguments={"intent": "x", "format": "svg"}),
                TextPart(text="more unheard text", provider_metadata={"gemini": {"thought_signature": "c2ln"}}),
            ],
        ),
    ]
    s.active_turn_id = "t1"
    return s


def test_record_interruption_truncates(manager):
    s = _session_with_reply(manager)
    manager.record_interruption(s, "t1", "Decode is memory bound ")
    reply = s.recent_turns[1]
    assert reply.interrupted
    assert reply.text == f"Decode is memory bound {INTERRUPTED_MARKER}"
    assert "reloads weights" not in reply.text
    assert reply.tool_calls and reply.tool_calls[0].id == "c1"  # tool pair untouched
    sig_parts = [p for p in reply.parts if p.provider_metadata]
    assert sig_parts and sig_parts[0].provider_metadata["gemini"]["thought_signature"] == "c2ln"
    assert s.active_turn_id is None


def test_record_interruption_unknown_turn(manager):
    s = _session_with_reply(manager)
    with pytest.raises(KeyError):
        manager.record_interruption(s, "nope", "x")


def test_close_session_persists_and_drops_ephemeral(manager, engine):
    s = _session_with_reply(manager)
    s.current_slide_index = 7
    s.probe_attempts = 1
    s.pending_events.append("[Job j1 dispatched]")
    manager.close_session(s, "Solid on decode; shaky on KV growth.")

    assert s.session_id not in manager.sessions
    project = manager.get_project("local", "proj_1")
    assert project.rolling_summary.startswith("Solid on decode")
    assert project.last_slide_index == 7

    with Session(engine) as db:
        row = db.get(ProjectRecord, ("local", "proj_1")).model_dump()
    for ephemeral in ("probe_attempts", "mode", "pending_events", "recent_turns", "active_turn_id"):
        assert ephemeral not in row


def test_init_db_adds_columns_to_an_older_database(tmp_path):
    """A DB created before a column existed gets it added, with its default."""
    import sqlite3

    from backend.db import init_db, make_engine

    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.execute(
        "CREATE TABLE projects (user_id VARCHAR NOT NULL, project_id VARCHAR NOT NULL, title VARCHAR NOT NULL, "
        "deck_asset_key VARCHAR, total_slides INTEGER NOT NULL, last_slide_index INTEGER NOT NULL, "
        "target_depth VARCHAR, syllabus JSON NOT NULL, misconceptions JSON NOT NULL, notes_markdown TEXT NOT NULL, "
        "citations JSON NOT NULL, assignments JSON NOT NULL, rolling_summary TEXT NOT NULL, "
        "PRIMARY KEY (user_id, project_id))"
    )
    con.execute("INSERT INTO projects VALUES ('local','old','Old deck',NULL,3,1,NULL,'[]','[]','','[]','[]','')")
    con.commit()
    con.close()

    engine = make_engine(f"sqlite:///{path}")
    init_db(engine)
    init_db(engine)  # idempotent
    from backend.state import StateManager

    project = StateManager(engine).get_project("local", "old")
    assert project.title == "Old deck" and project.baseline == ""
