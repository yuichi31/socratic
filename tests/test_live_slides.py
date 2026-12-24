"""A live slide in the lesson: the tutor hears what the student moved, talks about a drawn guess, and can move it too."""

import json

import pytest

from backend.agents.tools import MOVE_VALUE
from backend.authoring.persist import spec_key
from backend.llm.providers.mock import reply, tool_call
from backend.state import TutorMode
from tests.test_voice_session import _types, _wait_turn, harness  # noqa: F401  (harness is a fixture)

pytestmark = pytest.mark.anyio

SPEC = {"headline": "Price falls", "values": [
    {"id": "r", "label": "Market rate", "value": 5, "min": 1, "max": 10}, {"id": "n", "value": 3}]}


@pytest.fixture
def live(harness):  # noqa: F811
    voice, *_, svc = harness
    svc.storage.save_bytes(spec_key("local", "deck", 0), json.dumps(SPEC).encode())
    return harness


async def test_what_the_student_moved_reaches_the_tutor_once(live):
    voice, mock, *_ = live
    await voice.on_explored(0, {"r": 6, "n": 3}, "6% market: $973")
    await voice.on_explored(0, {"r": 9, "n": 3}, "9% market: $899")
    mock.push(reply("Right, it fell."), reply("Go on."))
    await voice.on_text("it went down")
    await _wait_turn(voice)
    system = mock.requests[0].system
    assert "The student moved Market rate up from 6 to 9 on slide 1" in system and "$899" in system and "$973" not in system
    assert "`r` Market rate (1 to 10, now 9)" in system and "`n`" not in system
    await voice.on_text("and now?")
    await _wait_turn(voice)
    assert "The student moved" not in mock.requests[1].system


async def test_moves_on_another_slide_or_of_nothing_are_ignored(live):
    voice, *_ = live
    await voice.on_explored(1, {"r": 9}, "")
    await voice.on_explored(0, {"r": 5}, "")
    assert voice.session.pending_events == []


async def test_a_drawn_guess_is_discussed_and_never_marked_as_an_answer(live):
    voice, mock, _, _, sent, _ = live
    voice.session.mode, voice.session.probe_attempts = TutorMode.SOCRATIC_PROBE, 1
    mock.push(reply("You had the fall right. Near 1% it is much steeper. Why would that be?"))
    await voice.on_guess(0, 0.84, "at 1% drew $1,050, really $1,118")
    await _wait_turn(voice)
    assert len(mock.requests) == 1 and "[DIRECTIVE: GUESS]" in mock.requests[0].system
    assert "at 1% drew $1,050" in mock.requests[0].messages[-1].text
    assert sent[0].type == "transcript" and sent[0].text == "I drew my guess. It matched about 84%."
    assert voice.session.mode == TutorMode.SOCRATIC_PROBE and voice.session.probe_attempts == 0


async def test_the_tutor_moves_the_slide(live):
    voice, mock, _, _, sent, _ = live
    mock.push(tool_call(MOVE_VALUE, "Watch the price.", id="r", to=40), reply("It drops."))
    await voice.on_text("show me")
    await _wait_turn(voice)
    moved = next(m for m in sent if m.type == "slide_value")
    assert (moved.id, moved.to) == ("r", 10)  # held to its range
    assert voice.session.slide_knobs[0].value == 10 and _types(sent)[-1] == "turn_end"


async def test_the_tool_is_only_offered_when_something_can_move(live):
    voice, mock, *_ = live
    mock.push(reply("One."), reply("Two."))
    await voice.on_text("hi")
    await _wait_turn(voice)
    await voice.on_slide(1)
    await voice.on_text("hi")
    await _wait_turn(voice)
    offered = [{t.name for t in r.tools or []} for r in mock.requests]
    assert MOVE_VALUE in offered[0] and MOVE_VALUE not in offered[1]
