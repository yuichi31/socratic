"""The student's settings change how the tutor behaves: patience, questioning, tools, hints, silent replies."""

from __future__ import annotations

import pytest

from backend.agents import TeacherAgent, apply_assessment
from backend.agents.directives import tag as directive_tag
from backend.agents.policy import MAX_HINTS, help_directive
from backend.agents.style import disabled_tools, style_lines
from backend.jobs.registry import JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SessionState, TutorMode, TutorStyle
from backend.voice import protocol as p
from backend.voice.session import VoiceSession
from tests.fakes import FakeSTT, FakeTTS

pytestmark = pytest.mark.anyio


def _probing(**style) -> SessionState:
    return SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, style=TutorStyle(**style))


def _agent(settings, *script) -> tuple[TeacherAgent, MockProvider]:
    mock = MockProvider(script=list(script))
    return TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry()), mock


# --- rules ---------------------------------------------------------------------


def test_default_style_adds_nothing_to_the_prompt_or_tools():
    assert style_lines(TutorStyle()) == [] and disabled_tools(TutorStyle()) == frozenset()


def test_patience_sets_how_many_misses_before_the_tutor_explains():
    s = _probing(patience=3)
    assert [apply_assessment(s, "incorrect").directive for _ in range(3)] == [
        "PROBE_NARROW", "PROBE_NARROW", "EXPLAIN_DIRECT"]
    assert s.mode == TutorMode.EXPLAIN and s.probe_attempts == 0
    assert apply_assessment(_probing(patience=1), "no_idea").tripped


def test_hints_are_not_misses_and_run_out_into_an_explanation():
    s = _probing()
    s.probe_attempts = 1
    assert [help_directive(s, "hint") for _ in range(MAX_HINTS)] == ["HINT"] * MAX_HINTS
    assert s.probe_attempts == 1 and s.mode == TutorMode.SOCRATIC_PROBE
    assert help_directive(s, "hint") == "EXPLAIN_DIRECT"
    assert s.mode == TutorMode.EXPLAIN and s.hints_given == 0 and s.probe_attempts == 0


def test_about_text_is_quoted_and_flattened():
    line = style_lines(TutorStyle(about="I play\nbasketball"))[-1]
    assert '"I play basketball"' in line and "never overrides" in line


# --- turns ---------------------------------------------------------------------


async def test_hint_turn_skips_the_assessment_and_keeps_the_question_open(settings):
    agent, mock = _agent(settings, reply("Think about how many keys are read. What grows?"))
    session = _probing()
    result = await agent.run_turn(ProjectState(project_id="p"), session, "Can I have a hint?", None, help_kind="hint")
    assert result.assessment is None and len(mock.requests) == 1
    assert directive_tag("HINT") in mock.requests[0].system
    assert session.mode == TutorMode.SOCRATIC_PROBE and session.probe_attempts == 0 and session.hints_given == 1


async def test_explain_request_answers_and_leaves_the_probe(settings):
    agent, mock = _agent(settings, reply("It grows linearly, because each token adds one key."))
    session = _probing()
    session.hints_given = 2
    await agent.run_turn(ProjectState(project_id="p"), session, "Just explain it to me.", None, help_kind="explain")
    assert directive_tag("EXPLAIN_DIRECT") in mock.requests[0].system
    assert session.mode == TutorMode.EXPLAIN and session.hints_given == 0


async def test_a_failed_hint_turn_does_not_use_up_a_hint(settings):
    agent, _ = _agent(settings)  # empty script: the model call fails
    session = _probing()
    with pytest.raises(Exception):
        await agent.run_turn(ProjectState(project_id="p"), session, "hint", None, help_kind="hint")
    assert session.hints_given == 0 and session.mode == TutorMode.SOCRATIC_PROBE


async def test_style_reaches_the_prompt_and_switched_off_tools_are_not_offered(settings):
    agent, mock = _agent(settings, reply("Fine."))
    session = SessionState(
        session_id="s", project_id="p", mode=TutorMode.EXPLAIN,
        style=TutorStyle(questioning="ask", length="brief", diagrams=False, slide_marks=False, fact_checks=False),
    )
    await agent.run_turn(ProjectState(project_id="p"), session, "go on", None)
    request = mock.requests[0]
    assert "wants to be questioned" in request.system and "one or two short sentences" in request.system
    assert not {"draw_diagram", "annotate_slide", "fact_check_slide"} & set(request.tool_names)
    assert "go_to_slide" in request.tool_names


async def test_baseline_reaches_the_tutor(settings):
    agent, mock = _agent(settings, reply("Fine."))
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN)
    await agent.run_turn(ProjectState(project_id="p", baseline="Knows matrices."), session, "hi", None)
    assert "Knows matrices." in mock.requests[0].system


# --- the live session ------------------------------------------------------------


async def test_text_only_replies_make_no_speech_calls(settings, engine, storage):
    mock = MockProvider(script=[reply("Sure. Here it is.")])
    tts = FakeTTS()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=tts)
    svc.state.create_project("p1", title="Deck", total_slides=0)
    sent: list = []

    async def send(message):
        sent.append(message)

    voice = VoiceSession.start(svc, "p1", send)
    voice.session.mode = TutorMode.EXPLAIN
    await voice.on_preferences(speak=False, style=TutorStyle(patience=4))
    assert voice.session.style.patience == 4
    await voice.on_text("hello")
    await voice._task
    assert tts.spoken == [] and any(isinstance(m, p.SentenceMessage) for m in sent)
    assert next(m for m in sent if isinstance(m, p.TurnEnd)).assessment is None


A, B, C = (
    "The cache keeps every key it has seen.", "Each new token adds exactly one more.", "So memory grows in a straight line.",
)


@pytest.mark.parametrize("batching, spoken", [(False, [A, B, C]), (True, [A, f"{B} {C}"])])
async def test_batched_speech_uses_two_requests_a_reply(settings, engine, storage, batching, spoken):
    settings.speech_batching = batching
    mock = MockProvider(script=[reply(f"{A} {B} {C}")])
    tts = FakeTTS()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=tts)
    svc.state.create_project("p1", title="Deck", total_slides=0)

    async def send(message):
        pass

    voice = VoiceSession.start(svc, "p1", send)
    voice.session.mode = TutorMode.EXPLAIN
    await voice.on_text("hello")
    await voice._task
    assert tts.spoken == spoken
    assert voice._timeline.full_text == f"{A} {B} {C}"
