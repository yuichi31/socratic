"""Swapped seats: what the pupil gets wrong, that it only knows what it was told, and what its quiz counts for."""

import asyncio
import json

import pytest

from backend.agents.pupil import NAME, PaperQuestion, _was_said, persona, sit_quiz, visit_for
from backend.curriculum.progress import record_concept_evidence, record_misconception, resolve_misconception, sync_chapter_concepts
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state import TutorMode
from backend.state.models import ProjectState, PupilVisit, SyllabusNode
from backend.voice import protocol as p
from backend.voice.session import VoiceSession
from tests.fakes import FakeSTT, FakeTTS

pytestmark = pytest.mark.anyio

BELIEF = "A bond's price is fixed because its payments are."


def _project(*, mistakes: bool = False) -> ProjectState:
    chapter = SyllabusNode(chapter_id="c1", title="Repricing", slide_range=(0, 1), key_concepts=["Market Yield", "Present Value"],
                           misconceptions=["When rates rise, old bonds pay more."])
    sync_chapter_concepts(chapter)
    project = ProjectState(project_id="deck", title="Bonds", total_slides=2, syllabus=[chapter])
    if mistakes:
        record_misconception(project, "c1", "Market Yield", BELIEF, 0)
    return project


# --- who comes in ---


def test_the_pupil_has_the_wrong_idea_the_student_had():
    project = _project(mistakes=True)
    visit = visit_for(project, 0)
    assert (visit.concept, visit.belief, visit.misconception_id) == ("Market Yield", BELIEF, project.misconceptions[0].id)
    resolve_misconception(project, visit.misconception_id)
    assert visit_for(project, 0).belief == BELIEF  # once theirs, long corrected: still the best thing to teach
    assert visit_for(project, 0, met=[BELIEF]).belief == "When rates rise, old bonds pay more."


def test_without_a_wrong_idea_it_asks_about_the_weakest_one():
    project = _project()
    project.syllabus[0].misconceptions = []
    record_concept_evidence(project, "c1", "Market Yield", 0.9)
    record_concept_evidence(project, "c1", "Present Value", 0.3)
    visit = visit_for(project, 1)
    assert visit.concept == "Present Value" and not visit.belief and "rough guess" in persona(visit, "Bonds")
    assert visit_for(ProjectState(project_id="x", title="An upload", total_slides=3), 0).concept == "An upload"


# --- the quiz ---


def test_a_quote_has_to_be_the_teachers():
    said = ["New bonds pay 50, so nobody buys yours at 30 unless it's cheaper.", "It gets a discount."]
    assert _was_said("nobody buys yours unless it's cheaper", said)
    assert _was_said("New bonds pay 50... It gets a discount.", said)  # joined from two moments
    assert not _was_said("New bonds pay 50. Price is the present value of its cash flows.", said)
    assert not _was_said("price is the present value of its cash flows", said) and not _was_said("", said)


QUESTIONS = [PaperQuestion(question=q, rubric=r) for q, r in (("Does the price stay?", "No, it falls"), ("Why?", "New ones pay more"), ("And at 2%?", "It rises"))]


async def test_what_was_not_taught_is_not_known(settings):
    answers = {"answers": [{"heard": "unless it's cheaper", "answer": "No, it has to get cheaper."},
                           {"heard": "yield to maturity equals the discount rate", "answer": "Because of yield to maturity."}]}  # and nothing for the third
    marks = {"marks": [{"score": 1, "note": "You said why nobody buys it."}, {"score": 0, "note": "You left out what new bonds pay."}, {"score": 0.5, "note": ""}]}
    mock = MockProvider([reply(json.dumps(answers)), reply(json.dumps(marks))])
    visit = PupilVisit(name=NAME, concept="Market Yield", belief=BELIEF, lines=[("pupil", "It stays!"), ("teacher", "Nobody buys yours at 30 unless it's cheaper.")])
    paper = await sit_quiz(ModelRouter(settings, {"mock": mock}), visit, "Bonds", QUESTIONS)
    assert [a.answer for a in paper.answers] == ["No, it has to get cheaper.", "I don't know. We didn't get to that.", "I don't know."]
    assert [a.verdict for a in paper.answers] == ["correct", "incorrect", "incorrect"] and paper.changed  # a lucky guess is not teaching
    assert round(paper.score, 2) == 0.33
    assert "It rests on: nothing the teacher said" in mock.requests[1].messages[0].parts[0].text
    assert "It stays!" not in mock.requests[0].messages[0].parts[0].text  # its own words are no source


# --- in a lesson ---

LINE = "I think the price stays the same. Why would it move?"


@pytest.fixture
def lesson(settings):
    def answer(call):
        text = call.messages[-1].parts[0].text
        if call.streamed:
            return reply(LINE)
        if "Write 3 short" in text:
            return reply(json.dumps({"questions": [q.model_dump() for q in QUESTIONS]}))
        if "you sit a quiz" in text:
            return reply(json.dumps({"answers": [{"heard": "has to get cheaper", "answer": "It falls."}] * 3}))
        return reply(json.dumps({"marks": [{"score": 1, "note": "You gave the reason."}] * 3}))

    mock, tts, sent = MockProvider([answer] * 40), FakeTTS(), []
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(text="It has to get cheaper."), tts=tts)
    svc.jobs.unregister("prepare_recap")
    svc.state.create_project("deck", title="Bonds", total_slides=2)
    svc.state.update_project("local", "deck", lambda s: s.__dict__.update({k: v for k, v in _project(mistakes=True).__dict__.items() if k in ("syllabus", "misconceptions")}))

    async def send(message):
        sent.append(message)

    voice = VoiceSession.start(svc, "deck", send)
    voice.session.mode = TutorMode.EXPLAIN
    return voice, mock, tts, sent, svc


async def _turn(voice):
    await asyncio.wait_for(voice._task, 5)


def _pupil(sent) -> list[str]:
    return [m.status for m in sent if m.type == "pupil"]


async def test_teach_quiz_and_what_it_counts_for(lesson):
    voice, mock, tts, sent, svc = lesson
    await voice.on_pupil("call")
    await _turn(voice)
    here = next(m for m in sent if m.type == "pupil")
    assert (here.name, here.concept) == (NAME, "Market Yield") and sent[1].mode == TutorMode.PUPIL
    assert set(tts.voices) == {"Leda"} and " ".join(m.text for m in sent if m.type == "sentence") == LINE
    assert BELIEF in next(r.system for r in mock.requests if r.streamed)

    await voice.on_pupil("quiz")
    assert sent[-1].type == "error" and "Teach Pip something first" in sent[-1].message

    await voice.on_utterance(b"wav", "audio/wav")  # said aloud, like any answer
    await _turn(voice)
    assert voice.session.pupil.lines[1] == ("teacher", "It has to get cheaper.")
    await voice.on_slide(1, narrate=True)  # showing a slide to the pupil doesn't bring the tutor back
    assert voice.session.mode == TutorMode.PUPIL and voice._task.done()

    await voice.on_pupil("quiz")
    await voice.on_text("psst, it falls")  # no prompting
    await asyncio.wait_for(voice._pupil_quiz, 5)
    assert _pupil(sent) == ["here", "writing", "marked"]
    paper = next(m for m in sent if m.type == "pupil" and m.status == "marked").paper
    assert paper.score == 1 and paper.changed and len(paper.answers) == 3
    project = svc.state.get_project("local", "deck")
    assert project.misconceptions[0].status == "resolved" and project.syllabus[0].concepts[0].score == 100
    assert voice.session.pupil is None and voice.session.mode == TutorMode.EXPLAIN
    assert "taught Market Yield to a pupil, who then got 3 of 3" in voice.session.pending_events[-1]
    assert voice._log == []  # what a pupil gets wrong on purpose stays out of the notes

    await voice.on_text("so what did I miss?")  # and the tutor is back
    await _turn(voice)
    assert tts.voices[-1] != "Leda" and voice.session.recent_turns


async def test_swapping_back_and_a_quiz_that_fails(lesson):
    voice, mock, _, sent, _ = lesson
    await voice.on_pupil("call")
    await _turn(voice)
    await voice.on_text("Look at what new bonds pay.")
    await _turn(voice)
    mock.script.clear()
    voice._pupil_questions = None
    await voice.on_pupil("quiz")
    await asyncio.wait_for(voice._pupil_quiz, 5)
    assert _pupil(sent) == ["here", "writing", "here"] and any(m.type == "error" and "quiz didn't work out" in m.message for m in sent)
    assert voice.session.pupil is not None  # nothing that was taught is lost
    await voice.on_pupil("leave")
    assert _pupil(sent)[-1] == "gone" and sent[-1].mode == TutorMode.EXPLAIN


async def test_interrupting_the_pupil_keeps_what_was_heard(lesson):
    voice, _, _, sent, _ = lesson
    await voice.on_pupil("call")
    await _turn(voice)
    await voice.on_interrupt(voice._turn_id, 0)
    assert voice.session.pupil.lines == [("pupil", "…")] and any(m.type == "interrupted" for m in sent)


def test_the_protocol_knows_the_pupil():
    assert p.CLIENT_MESSAGES.validate_python({"type": "pupil", "do": "quiz"}).do == "quiz"
