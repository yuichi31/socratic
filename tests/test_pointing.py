"""Marks on slides, and values moved because the student asked to see them."""

import pytest

from backend.agents.pointing import aim, parts_in
from backend.agents.policy import apply_assessment, asked_value
from backend.agents.teacher import SlideAnnotationEvent, SlideValueEvent, TeacherAgent
from backend.agents.tools import ASSESS
from backend.llm.providers.mock import MockProvider, reply, tool_call
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.jobs.registry import JobRegistry
from backend.state.models import ProjectState, SessionState, SlideKnob, TutorMode

NOTES = "Role: worked example.\nParts you can mark (annotate_slide target): headline [37,40,560,130]; Coupon after one year [51,250,949,340]; Fair price today [51,640,949,720]"
RATE = SlideKnob(id="r", label="Market rate", value=7, min=1, max=12)
YEARS = SlideKnob(id="n", label="Years to run", value=10, min=1, max=30)


def test_the_notes_list_the_parts():
    assert parts_in(NOTES) == {"headline": (37, 40, 560, 130), "Coupon after one year": (51, 250, 949, 340), "Fair price today": (51, 640, 949, 720)}
    assert parts_in(None) == {} and parts_in("Say this first [slowly].") == {}


@pytest.mark.parametrize("mark", [
    {"kind": "box", "target": "Fair price today"},
    {"kind": "box", "target": "the fair price"},  # near enough
    {"kind": "box", "x": 100, "y": 632, "x2": 900, "y2": 700, "label": "here"},  # nearly on it
])
def test_a_mark_lands_on_the_part_it_means(mark):
    out = aim(mark, NOTES)
    assert (out["x"], out["y"], out["x2"], out["y2"]) == (43, 629, 957, 731)


def test_each_kind_of_mark_gets_its_own_coordinates():
    circle = aim({"kind": "circle", "target": "headline"}, NOTES)
    assert (circle["x"], circle["y"]) == (298.5, 85) and circle["x2"] > 523
    arrow = aim({"kind": "arrow", "target": "headline"}, NOTES)
    assert arrow["x"] > arrow["x2"] == 568 and arrow["y2"] == 85  # from the roomy side, up to the edge


def test_a_whole_curve_is_pointed_at_instead_of_framed():
    out = aim({"kind": "circle", "target": "Bond price"}, "Parts you can mark (annotate_slide target): Bond price [100,300,600,800]")
    assert out["kind"] == "arrow" and (out["x2"], out["y2"]) == (358, 536)  # where a line across the box passes


def test_a_slide_without_a_list_keeps_the_coordinates():
    mark = {"kind": "circle", "x": 480, "y": 320, "x2": 240, "y2": 110}
    assert aim(mark, "Talk slowly.") == mark


@pytest.mark.parametrize("text, knobs, to", [
    ("Show me what happens when the market rate is 10%", [RATE], ("r", 10)),
    ("what if it goes from 5% to 8%?", [RATE], ("r", 8)),
    ("try 20 years", [RATE, YEARS], ("n", 20)),
    ("I think it would be 10%", [RATE], None),  # an answer
    ("show me 3", [RATE, YEARS], None),  # which one?
    ("what if it is 40%?", [RATE], None),  # off the scale
    ("show me 7%", [RATE], None),  # already there
])
def test_what_the_student_asked_to_see(text, knobs, to):
    got = asked_value(text, knobs)
    assert (got and (got[0].id, got[1])) == to


def test_a_question_is_not_a_wrong_answer():
    s = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, probe_attempts=1)
    t = apply_assessment(s, "not_an_answer")
    assert (t.assessment, t.directive, t.tripped, s.probe_attempts, s.mode) == (None, "REPLY", False, 1, TutorMode.SOCRATIC_PROBE)


@pytest.mark.anyio
async def test_a_request_moves_the_figure_and_leaves_the_score_alone(settings):
    mock = MockProvider()
    mock.push(tool_call(ASSESS, assessment="not_an_answer", concept="Discounting"), tool_call("annotate_slide", kind="box", target="Fair price today"),
              reply("At 10% the price falls to $814. What happens to the last payment?"))
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    project = ProjectState(project_id="p", title="Bonds", total_slides=3)
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, probe_attempts=1, slide_knobs=[RATE.model_copy()])
    events = [e async for e in agent.stream_turn(project, session, "Show me what happens at 10%", None, teaching_notes=NOTES)]
    moved = [e for e in events if isinstance(e, SlideValueEvent)]
    assert [(m.id, m.to) for m in moved] == [("r", 10)] and session.slide_knobs[0].value == 10
    assert "headline; Coupon after one year; Fair price today" in mock.requests[1].system  # names, not numbers
    assert "has just moved to 10" in mock.requests[1].system and "move_slide_value" not in mock.requests[1].tool_names
    mark = next(e for e in events if isinstance(e, SlideAnnotationEvent)).annotation
    assert (mark.x, mark.y2) == (43, 731)
    assert events[-1].result.assessment is None and session.probe_attempts == 1 and session.mode == TutorMode.SOCRATIC_PROBE


@pytest.mark.anyio
async def test_just_tell_me_is_the_button_in_words(settings):
    mock = MockProvider()
    mock.push(reply("A coupon is the interest the bond pays you, usually twice a year."))
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.SOCRATIC_PROBE, probe_attempts=1)
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    result = await agent.run_turn(ProjectState(project_id="p", title="Bonds", total_slides=3), session, "no idea, just tell me what a coupon is", None)
    assert result.directive == "EXPLAIN_DIRECT" and result.assessment is None and len(mock.requests) == 1


@pytest.mark.anyio
async def test_notes_to_self_and_repeats_never_reach_the_student(settings):
    mock = MockProvider()
    first = tool_call("annotate_slide", kind="box", target="headline")
    first.message.parts.insert(0, TextPart(text="[Probe_narrow] We build a grid of every word. It has a score in each cell."))
    mock.push(first, reply("[brisk] We build a grid of every word. How many cells for four words, counting array[i]?"))
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN)
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    result = await agent.run_turn(ProjectState(project_id="p", title="Attention", total_slides=3), session, "Go on", None, teaching_notes=NOTES)
    assert result.reply_text == "We build a grid of every word. It has a score in each cell. How many cells for four words, counting array[i]?"


@pytest.mark.anyio
async def test_a_tool_call_written_into_the_reply_is_made_instead(settings):
    mock = MockProvider()
    mock.push(reply('The payments never change. [annotate_slide kind="box" target="Fair price today"]\n\nSo the price has to. [move_slide_value id="r" to=9]'))
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN, slide_knobs=[RATE.model_copy()])
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    events = [e async for e in agent.stream_turn(ProjectState(project_id="p", title="Bonds", total_slides=3), session, "Go on", None, teaching_notes=NOTES)]
    assert [type(e).__name__ for e in events] == ["SentenceEvent", "SlideAnnotationEvent", "SentenceEvent", "SlideValueEvent", "TurnDone"]
    assert events[1].annotation.y2 == 731 and events[3].to == 9
    assert events[-1].result.reply_text == "The payments never change. So the price has to."
    assert "[" not in session.recent_turns[-1].parts[0].text


@pytest.mark.anyio
async def test_a_reply_that_has_asked_its_question_is_not_continued(settings):
    mock = MockProvider()
    step = tool_call("annotate_slide", kind="box", target="headline")
    step.message.parts.insert(0, TextPart(text="The grid scores every pair. How many pairs do ten words make?"))
    mock.push(step)  # a second call would find the script empty
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN)
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    result = await agent.run_turn(ProjectState(project_id="p", title="Attention", total_slides=3), session, "Go on", None, teaching_notes=NOTES)
    assert result.reply_text.endswith("ten words make?") and session.mode == TutorMode.SOCRATIC_PROBE


@pytest.mark.anyio
async def test_planning_sent_as_a_reply_is_dropped_and_asked_for_again(settings):
    mock = MockProvider()
    mock.push(reply("attachedthought The student is on slide 4. The goal is to explain prices."), reply("Price falls when rates rise. Why?"))
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN)
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    result = await agent.run_turn(ProjectState(project_id="p", title="Bonds", total_slides=4), session, "Go on", None)
    assert result.reply_text == "Price falls when rates rise. Why?" and "goal" not in str(session.recent_turns)
