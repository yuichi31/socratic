import pytest

from backend.agents import TeacherAgent, apply_assessment, next_mode_after_reply, whiteboard_hash
from backend.agents.directives import tag
from backend.agents import asks_question
from backend.agents.teacher import MAX_REPLY_STEPS
from backend.agents.tools import ASSESS
from backend.jobs import JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.llm.schemas import ForcedTool, ImagePart
from backend.state import SessionState, SyllabusNode, TutorMode

SLIDE = b"\x89PNG-slide"
WB = b"\x89PNG-whiteboard"


@pytest.fixture
def env(settings, manager):
    mock = MockProvider()
    jobs = JobRegistry()
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), jobs, state_manager=manager)
    project = manager.create_project(
        "p",
        title="Deck",
        total_slides=20,
        syllabus=[SyllabusNode(chapter_id="ch_1", title="Intro", slide_range=(0, 9))],
    )
    session = manager.start_session("local", "p")
    session.active_chapter_id = "ch_1"
    return mock, jobs, agent, project, session


# pure state machine


@pytest.mark.parametrize("assessment", ["partial", "incorrect", "no_idea"])
def test_first_miss_probes_narrower(assessment):
    s = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE)
    t = apply_assessment(s, assessment)
    assert (t.directive, t.tripped, t.attempt, s.probe_attempts) == ("PROBE_NARROW", False, 1, 1)
    assert s.mode == TutorMode.SOCRATIC_PROBE


def test_second_miss_trips_breaker_and_resets():
    s = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, probe_attempts=1)
    t = apply_assessment(s, "no_idea")
    assert (t.directive, t.tripped, t.attempt) == ("EXPLAIN_DIRECT", True, 2)
    assert s.mode == TutorMode.EXPLAIN and s.probe_attempts == 0


def test_correct_resets_attempts():
    s = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, probe_attempts=1)
    t = apply_assessment(s, "correct")
    assert (t.directive, t.tripped, s.probe_attempts) == ("CONFIRM", False, 0)


@pytest.mark.parametrize(
    "mode, text, tripped, directive, expected",
    [
        (TutorMode.EXPLAIN, "So what happens next?", False, "EXPLAIN", TutorMode.SOCRATIC_PROBE),
        (TutorMode.EXPLAIN, "What happens next? Take your time.", False, "EXPLAIN", TutorMode.SOCRATIC_PROBE),
        (TutorMode.EXPLAIN, "That's the idea.", False, "EXPLAIN", TutorMode.EXPLAIN),
        (TutorMode.SOCRATIC_PROBE, "Right. Moving on.", False, "CONFIRM", TutorMode.EXPLAIN),
        (TutorMode.SOCRATIC_PROBE, "Think about the guest book.", False, "PROBE_NARROW", TutorMode.SOCRATIC_PROBE),
        (TutorMode.SOCRATIC_PROBE, "What would you predict?", True, "EXPLAIN_DIRECT", TutorMode.EXPLAIN),
        (TutorMode.WHITEBOARD_CRITIQUE, "Can you fix the arrow?", False, "WHITEBOARD_CRITIQUE", TutorMode.WHITEBOARD_CRITIQUE),
        (TutorMode.CALIBRATE, "Which depth do you want?", False, "CALIBRATE", TutorMode.CALIBRATE),
    ],
)
def test_next_mode_rule(mode, text, tripped, directive, expected):
    assert next_mode_after_reply(mode, text, tripped, directive) == expected


def test_asks_question():
    assert asks_question('Does that make sense?" ')
    assert asks_question("Which way should it point? Take your time.")
    assert not asks_question("Is it quadratic? No. It is linear. Each token adds one entry.")
    assert not asks_question("")


@pytest.mark.anyio
async def test_trailing_sentence_after_probe_keeps_breaker_alive(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.SOCRATIC_PROBE
    mock.push(
        tool_call(ASSESS, assessment="no_idea"),
        reply("Think of a bus. What happens to cost per rider with thirty riders? Take your time."),
        tool_call(ASSESS, assessment="no_idea"),
        reply("Here is the answer: one weight read serves the whole batch."),
    )
    await agent.run_turn(project, session, "no idea", SLIDE)
    assert session.mode == TutorMode.SOCRATIC_PROBE and session.probe_attempts == 1
    res = await agent.run_turn(project, session, "still no idea", SLIDE)
    assert res.tripped and tag("EXPLAIN_DIRECT") in mock.requests[3].system


# turn runner


@pytest.mark.anyio
async def test_single_step_outside_probe(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(reply("Prefill is parallel."))
    res = await agent.run_turn(project, session, "explain", SLIDE)
    assert res.model_calls == 1 and mock.requests[0].tool_choice == "auto"
    assert ASSESS not in mock.requests[0].tool_names
    assert tag("EXPLAIN") in mock.requests[0].system
    assert res.reply_text == "Prefill is parallel."
    assert session.active_turn_id == res.turn_id


@pytest.mark.anyio
async def test_probe_turn_is_two_step_and_step1_text_is_not_spoken(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.SOCRATIC_PROBE
    mock.push(tool_call(ASSESS, "premature text", assessment="correct"), reply("Yes, exactly. Next idea."))
    res = await agent.run_turn(project, session, "it's linear", SLIDE)
    first, second = mock.requests
    assert first.tool_choice == ForcedTool(name=ASSESS) and ASSESS in first.tool_names
    assert second.tool_choice == "auto" and ASSESS not in second.tool_names
    assert tag("CONFIRM") in second.system
    assert res.reply_text == "Yes, exactly. Next idea." and res.assessment == "correct"
    assert session.mode == TutorMode.EXPLAIN  # no question asked -> explaining


@pytest.mark.anyio
async def test_model_skipping_forced_assessment_degrades_gracefully(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.SOCRATIC_PROBE
    mock.push(reply("text instead of a tool call"), reply("What do you think?"))
    res = await agent.run_turn(project, session, "hmm", SLIDE)
    assert res.assessment is None and session.probe_attempts == 0
    assert tag("SOCRATIC_PROBE") in mock.requests[1].system


@pytest.mark.anyio
async def test_malformed_assessment_is_reported_not_crashing(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.SOCRATIC_PROBE
    mock.push(tool_call(ASSESS, assessment="maybe"), reply("Let's try again?"))
    res = await agent.run_turn(project, session, "?", SLIDE)
    tool_msg = [m for m in mock.requests[1].messages if m.role == "tool"][-1]
    assert tool_msg.parts[0].result["status"] == "error"
    assert res.assessment is None


@pytest.mark.anyio
async def test_assessment_tool_rejected_in_reply_phase(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(tool_call(ASSESS, assessment="correct"), reply("ok"))
    await agent.run_turn(project, session, "x", SLIDE)
    assert session.probe_attempts == 0
    tool_msg = [m for m in mock.requests[1].messages if m.role == "tool"][-1]
    assert tool_msg.parts[0].result["status"] == "error"


@pytest.mark.anyio
async def test_sync_tools_mutate_state_without_job_ids(env, manager):
    mock, jobs, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(
        tool_call("update_syllabus_depth", chapter_id="ch_1", depth="math"),
        tool_call("log_misconception", concept="KV", description="quadratic"),
        tool_call("log_misconception", concept="kv", description="dup"),
        reply("done"),
    )
    res = await agent.run_turn(project, session, "go deeper", SLIDE)
    results = [m.parts[0].result for m in session.recent_turns if m.role == "tool"]
    assert results[0] == {"status": "updated", "chapter_id": "ch_1", "depth": "math"}
    assert results[1]["status"] == "logged" and "job_id" not in results[1]
    assert results[2]["status"] == "already_logged"
    assert not jobs.jobs()
    saved = manager.get_project("local", "p")
    assert saved.syllabus[0].depth == "math" and saved.misconceptions[0].chapter_id == "ch_1"
    assert res.tool_calls == ["update_syllabus_depth", "log_misconception", "log_misconception"]


@pytest.mark.anyio
async def test_async_tools_dispatch_and_return_immediately(env):
    mock, jobs, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(tool_call("draw_diagram", "Let me sketch that.", intent="kv cache", format="svg"), reply("Meanwhile..."))
    res = await agent.run_turn(project, session, "show me", SLIDE)
    tool_msg = [m for m in session.recent_turns if m.role == "tool"][0]
    assert tool_msg.parts[0].result == {"status": "dispatched", "job_id": "job_1"}
    assert jobs.get("job_1").status == "dispatched"
    assert res.reply_text == "Let me sketch that. Meanwhile..."


@pytest.mark.anyio
async def test_bad_tool_args_and_unknown_tools(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(tool_call("fact_check_slide", slide_index=-1), tool_call("rm_rf"), reply("ok"))
    await agent.run_turn(project, session, "x", SLIDE)
    results = [m.parts[0].result for m in session.recent_turns if m.role == "tool"]
    assert results[0]["status"] == "error" and results[1]["status"] == "error"


@pytest.mark.anyio
async def test_reply_loop_is_bounded(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(*[tool_call("draw_diagram", intent=str(i)) for i in range(MAX_REPLY_STEPS + 2)])
    res = await agent.run_turn(project, session, "x", SLIDE)
    assert res.model_calls == MAX_REPLY_STEPS
    assert mock.requests[-1].tool_choice == "none"


@pytest.mark.anyio
async def test_whiteboard_dedup_and_critique_override(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(*[reply("ok.") for _ in range(4)])
    r1 = await agent.run_turn(project, session, "sketch", SLIDE, whiteboard_png=WB, whiteboard_summary="A->B")
    r2 = await agent.run_turn(project, session, "same", SLIDE, whiteboard_png=WB)
    session.mode = TutorMode.WHITEBOARD_CRITIQUE
    r3 = await agent.run_turn(project, session, "critique", SLIDE, whiteboard_png=WB)
    session.mode = TutorMode.EXPLAIN
    r4 = await agent.run_turn(project, session, "changed", SLIDE, whiteboard_png=WB + b"2")
    assert [r.whiteboard_attached for r in (r1, r2, r3, r4)] == [True, False, True, True]
    assert session.last_whiteboard_hash == whiteboard_hash(WB + b"2")
    assert "A->B" in mock.requests[1].system


@pytest.mark.anyio
async def test_only_current_turn_carries_image_bytes_and_history_capped(env):
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    mock.push(*[reply("ok.") for _ in range(11)])
    for i in range(11):
        await agent.run_turn(project, session, f"q{i}", SLIDE)
    last = mock.requests[-1]
    images = [(m.turn_id, p) for m in last.messages for p in m.parts if isinstance(p, ImagePart)]
    current = last.messages[-1].turn_id
    assert all(p.data is None for tid, p in images if tid != current)
    assert [p.data for tid, p in images if tid == current] == [SLIDE]
    assert len({m.turn_id for m in session.recent_turns}) == 8
    assert all(p.data is None for m in session.recent_turns for p in m.parts if isinstance(p, ImagePart))


@pytest.mark.anyio
async def test_pending_events_delivered_once(env):
    mock, jobs, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    job = jobs.dispatch(session, "fact_check_slide", {"slide_index": 1, "claim": "c"})
    jobs.complete(job.job_id, {"summary": "outdated"})
    mock.push(reply("Update: that slide is outdated."), reply("ok"))
    await agent.run_turn(project, session, "any news?", SLIDE)
    assert "outdated" in mock.requests[0].system
    assert session.pending_events == []
    await agent.run_turn(project, session, "next", SLIDE)
    assert "Background updates" not in mock.requests[1].system


@pytest.mark.anyio
async def test_context_includes_summary_and_open_misconceptions(env, manager):
    mock, _, agent, project, session = env
    project.rolling_summary = "Solid on prefill."
    manager.save_project(project)  # tools refresh the turn's copy from the DB
    session.mode = TutorMode.EXPLAIN
    mock.push(tool_call("log_misconception", concept="KV", description="quadratic"), reply("ok"), reply("ok"))
    await agent.run_turn(
        project, session, "a", SLIDE, slide_text="KV cache slide",
        prev_slide_summary="Intro slide", next_slide_summary="Batching slide",
    )
    await agent.run_turn(project, session, "b", SLIDE)
    first_sys = mock.requests[0].system
    assert "chapter_id: ch_1" in first_sys and "Intro slide" in first_sys and "Batching slide" in first_sys
    system = mock.requests[-1].system
    assert "Solid on prefill." in system and "KV: quadratic" in system
    assert "KV cache slide" in first_sys


@pytest.mark.anyio
async def test_tool_writes_do_not_clobber_other_writers(env, manager):
    """The voice turn holds an old copy of the project; a REST handler changes the
    stored one meanwhile. A tool call must keep the REST change."""
    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    manager.update_project("local", "p", lambda p: setattr(p, "notes_markdown", "written elsewhere"))
    mock.push(tool_call("log_misconception", concept="KV", description="quadratic"), reply("ok"))
    await agent.run_turn(project, session, "x", SLIDE)
    stored = manager.get_project("local", "p")
    assert stored.notes_markdown == "written elsewhere" and len(stored.misconceptions) == 1
    assert project.notes_markdown == "written elsewhere"  # turn's copy refreshed too


@pytest.mark.anyio
async def test_set_calibration_tool_ends_calibrate_mode(env, manager):
    mock, _, agent, project, session = env
    session.mode = TutorMode.CALIBRATE
    mock.push(tool_call("set_calibration", target_depth="math", baseline="knows transformers"), reply("Great, let's start."))
    res = await agent.run_turn(project, session, "I want the math", SLIDE)
    stored = manager.get_project("local", "p")
    assert stored.target_depth == "math" and stored.baseline == "knows transformers"
    assert stored.syllabus[0].depth == "math"
    assert res.calibrated and session.mode == TutorMode.EXPLAIN


@pytest.mark.anyio
async def test_pre_speech_failure_restores_whiteboard_hash(env):
    from backend.llm.providers.base import ProviderError

    mock, _, agent, project, session = env
    session.mode = TutorMode.EXPLAIN
    session.last_whiteboard_hash, session.last_whiteboard_summary = "old-hash", "old summary"
    with pytest.raises(ProviderError):  # empty script fails before speaking
        await agent.run_turn(project, session, "look", SLIDE, whiteboard_png=WB, whiteboard_summary="new summary")
    assert session.last_whiteboard_hash == "old-hash" and session.last_whiteboard_summary == "old summary"
