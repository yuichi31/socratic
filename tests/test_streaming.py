"""Streaming turns: sentence events, and cancellation (barge-in) leaving valid history."""

import asyncio

import pytest

from backend.agents.sentences import SentenceSplitter
from backend.agents.teacher import SentenceEvent, TeacherAgent, TurnDone
from backend.agents.tools import ASSESS
from backend.jobs import JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.llm.schemas import ToolCallPart, ToolResultPart
from backend.state import INTERRUPTED_MARKER, TutorMode

SLIDE = b"\x89PNG-slide"
LONG = (
    "Decode reads every weight from memory for each new token. "
    "That memory traffic, not the math, sets the speed. "
    "Batching lets one read serve many sequences at once."
)


# sentence splitting


def test_splitter_emits_complete_sentences_as_text_streams():
    s = SentenceSplitter()
    got = []
    for piece in ["Decode reads every weight ", "from memory. That traffic", " sets the speed! Next"]:
        got += s.feed(piece)
    assert got == ["Decode reads every weight from memory.", "That traffic sets the speed!"]
    assert s.flush() == ["Next"] and s.flush() == []


def test_splitter_joins_short_sentences_and_skips_abbreviations():
    s = SentenceSplitter()
    assert s.feed("Yes. Exactly right, e.g. when the batch grows. ") == [
        "Yes. Exactly right, e.g. when the batch grows."
    ]
    assert s.feed("It is 3.5 times faster. ") == ["It is 3.5 times faster."]


# streaming turns


@pytest.fixture
def env(settings, manager):
    mock = MockProvider()
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry(), state_manager=manager)
    project = manager.create_project("p", title="Deck")
    session = manager.start_session("local", "p")
    session.mode = TutorMode.EXPLAIN
    return mock, agent, project, session, manager


@pytest.mark.anyio
async def test_stream_turn_yields_sentences_then_done(env):
    mock, agent, project, session, _ = env
    mock.push(reply(LONG))
    events = [e async for e in agent.stream_turn(project, session, "why is decode slow?", SLIDE)]
    sentences = [e for e in events if isinstance(e, SentenceEvent)]
    assert [s.seq for s in sentences] == [0, 1, 2]
    assert sentences[0].text.startswith("Decode reads") and isinstance(events[-1], TurnDone)
    assert events[-1].result.reply_text == LONG
    assert mock.requests[0].streamed


@pytest.mark.anyio
async def test_sentences_continue_across_tool_steps(env):
    mock, agent, project, session, _ = env
    mock.push(tool_call("draw_diagram", "Let me sketch that for you.", intent="kv"), reply("Meanwhile, think about the cache."))
    events = [e async for e in agent.stream_turn(project, session, "show me", SLIDE)]
    assert [e.text for e in events if isinstance(e, SentenceEvent)] == [
        "Let me sketch that for you.",
        "Meanwhile, think about the cache.",
    ]


async def _cancel_after_first_sentence(agent, project, session, **kw):
    first = asyncio.Event()
    seen: list = []

    async def consume():
        async for event in agent.stream_turn(project, session, "go on", SLIDE, **kw):
            seen.append(event)
            if isinstance(event, SentenceEvent):
                first.set()

    task = asyncio.create_task(consume())
    await asyncio.wait_for(first.wait(), timeout=2)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    return seen


@pytest.mark.anyio
async def test_cancel_mid_reply_records_partial_turn(env):
    mock, agent, project, session, manager = env
    mock.chunk_delay = 0.01
    mock.push(reply(LONG))
    seen = await _cancel_after_first_sentence(agent, project, session)
    assert not any(isinstance(e, TurnDone) for e in seen)

    turn_id = session.active_turn_id
    roles = [m.role for m in session.recent_turns if m.turn_id == turn_id]
    assert roles == ["user", "assistant"]
    partial = session.recent_turns[-1]
    assert partial.text.startswith("Decode reads every weight") and partial.text != LONG
    assert not partial.tool_calls and not any(p.provider_metadata for p in partial.parts)

    manager.record_interruption(session, turn_id, "Decode reads every weight from")
    assert session.recent_turns[-1].text == f"Decode reads every weight from {INTERRUPTED_MARKER}"
    assert session.active_turn_id is None


@pytest.mark.anyio
async def test_cancel_after_tool_step_keeps_tool_pair_intact(env):
    mock, agent, project, session, _ = env
    mock.chunk_delay = 0.01
    mock.push(tool_call("draw_diagram", "Let me sketch that for you.", intent="kv"), reply(LONG))
    await _cancel_after_first_sentence(agent, project, session)
    await asyncio.sleep(0)
    calls = {p.id for m in session.recent_turns for p in m.parts if isinstance(p, ToolCallPart)}
    results = {p.call_id for m in session.recent_turns for p in m.parts if isinstance(p, ToolResultPart)}
    assert calls == results and len(calls) <= 1


@pytest.mark.anyio
async def test_cancel_keeps_assessment_state(env):
    mock, agent, project, session, _ = env
    session.mode = TutorMode.SOCRATIC_PROBE
    session.probe_attempts = 1
    mock.chunk_delay = 0.01
    mock.push(tool_call(ASSESS, assessment="no_idea"), reply(LONG))
    await _cancel_after_first_sentence(agent, project, session)
    # breaker tripped in step 1 even though the explanation was cut off
    assert session.mode == TutorMode.EXPLAIN and session.probe_attempts == 0


def test_interruption_spanning_several_messages(manager):
    from backend.llm.schemas import CanonicalMessage, TextPart

    manager.create_project("q")
    s = manager.start_session("local", "q")
    s.recent_turns = [
        CanonicalMessage(role="user", turn_id="t", parts=[TextPart(text="show me")]),
        CanonicalMessage(role="assistant", turn_id="t", parts=[TextPart(text="Let me sketch that."), ToolCallPart(id="c", name="draw_diagram")]),
        CanonicalMessage(role="tool", turn_id="t", parts=[ToolResultPart(call_id="c", name="draw_diagram")]),
        CanonicalMessage(role="assistant", turn_id="t", parts=[TextPart(text="Meanwhile think about the cache size.")]),
        CanonicalMessage(role="assistant", turn_id="t", parts=[TextPart(text="Never heard at all.")]),
    ]
    manager.record_interruption(s, "t", "Let me sketch that. Meanwhile think")
    texts = [m.text for m in s.recent_turns if m.role == "assistant"]
    assert texts == ["Let me sketch that.", f"Meanwhile think {INTERRUPTED_MARKER}", ""]
    assert s.recent_turns[1].tool_calls  # tool call kept
