"""Recap quizzes: where they go, MCQ items, generation, grading, mastery, and when the session writes them."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from backend.api.app import create_app
from backend.curriculum import assignments as gen
from backend.curriculum.grading import grade_mcq
from backend.curriculum.models import Answer, AssignmentItem
from backend.curriculum.progress import chapter_mastery_evidence, recap_span
from backend.curriculum.service import CurriculumService, ItemSubmission, Submission
from backend.ingestion import ingest_pdf
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SyllabusNode, recap_points
from backend.voice.session import VoiceSession
from tests.fakes import FakeSTT, FakeTTS, pdf_bytes

pytestmark = pytest.mark.anyio


# --- where recaps go -----------------------------------------------------------


def test_recap_points_keep_sensible_breaks_and_split_long_spans():
    assert recap_points(0, 4) == [4]  # short chapter: one recap at its end
    assert recap_points(0, 11) == [5, 11]  # 12 slides with no breaks: split evenly
    assert recap_points(0, 11, [3]) == [3, 11]  # the professor's break is kept
    assert recap_points(0, 11, [0, 1, 10]) == [5, 11]  # breaks leaving under 3 slides are dropped
    assert recap_points(10, 29, [15]) == [15, 22, 29]  # the 14-slide remainder is split
    assert recap_points(5, 5) == [5] and recap_points(5, 4) == []


def test_syllabus_node_normalizes_recaps_and_reports_spans():
    legacy = SyllabusNode(chapter_id="ch_1", title="t", slide_range=(2, 13))  # stored before recaps existed
    assert legacy.recap_after == [7, 13] and legacy.recap_segments() == [(2, 7), (8, 13)]
    project = ProjectState(project_id="p", syllabus=[legacy])
    chapter, first, last = recap_span(project, 9)
    assert chapter.chapter_id == "ch_1" and (first, last) == (8, 13)
    assert recap_span(project, 0) is None


# --- multiple choice -----------------------------------------------------------


def _mcq(**overrides) -> AssignmentItem:
    data = dict(id="q1", kind="mcq", prompt="A cache with 30% hit rate and miss cost 10x hit...", concept="hit rate",
                options=["Always faster", "Slower", "Same", "Depends on TTL"], correct=1,
                explanations=["Ignores miss cost", "Below break-even", "Not equal", "TTL is irrelevant here"],
                option_misconceptions=["any cache is faster", "", "costs cancel", "TTL sets speed"])
    data.update(overrides)
    return AssignmentItem(**data)


def test_mcq_validation_and_hidden_answer():
    item = _mcq()
    public = item.public()
    assert public["options"] == item.options
    assert "correct" not in public and "explanations" not in public and "option_misconceptions" not in public
    revealed = item.public(reveal=True)
    assert revealed["correct"] == 1 and revealed["explanations"][1] == "Below break-even"
    for bad in (dict(options=["a", "b"]), dict(correct=7), dict(correct=None), dict(options=["a", "A", "b", "c"])):
        with pytest.raises(ValueError):
            _mcq(**bad)
    assert _mcq(option_misconceptions=["x", "should be cleared", "", ""]).option_misconceptions[1] == ""


def test_mcq_grading_logs_the_misconception_behind_a_wrong_choice():
    item = _mcq()
    right = grade_mcq(item, Answer(choice=1))
    assert right.grade.verdict == "correct" and right.misconception is None and "Below break-even" in right.grade.feedback
    wrong = grade_mcq(item, Answer(choice=0))
    assert wrong.grade.score == 0 and wrong.misconception == ("hit rate", "any cache is faster")
    assert "You chose A" in wrong.grade.feedback and "The answer is B" in wrong.grade.feedback
    assert grade_mcq(item, Answer()).grade.verdict == "incorrect"


def test_mcq_answer_summary_and_debrief_lines():
    from backend.agents.context import answer_summary, debrief_lines
    from backend.curriculum.models import Assignment

    item = _mcq()
    assert answer_summary(item, Answer(choice=0)) == "A: Always faster"
    assert answer_summary(item, Answer(choice=None)) == "(no option chosen)"
    assert answer_summary(item, Answer(choice=99)) == "(no option chosen)"

    graded = grade_mcq(item, Answer(choice=0))
    assignment = Assignment(
        assignment_id="rcp_1",
        kind="recap",
        chapter_id="ch_1",
        title="Recap: Caching",
        items=[item],
        status="graded",
        answers={item.id: Answer(choice=0)},
        grades=[graded.grade],
        score=0.0,
        created_at="now",
    )
    joined = "\n".join(debrief_lines(assignment))
    assert "Student: A: Always faster" in joined
    assert "Grader: You chose A" in joined


# --- generation, service, mastery ------------------------------------------------


def _recap_json(n_mcq=3, n_open=2):
    items = [dict(kind="mcq", prompt=f"m{i}: a new scenario", difficulty=1 + i % 3, concept="KV cache",
                  options=["a", "b", "c", "d"], correct=i % 4, explanations=["ea", "eb", "ec", "ed"],
                  option_misconceptions=["ma", "mb", "mc", "md"]) for i in range(n_mcq)]
    items += [dict(kind="short_answer", prompt=f"s{i}: predict for a new model", difficulty=2, rubric="r",
                   concept="batching") for i in range(n_open)]
    return {"title": "Recap", "items": items}


SYLLABUS = {"chapters": [
    {"title": "KV cache", "first_slide": 1, "last_slide": 6, "summary": "s", "key_concepts": ["KV cache"]},
    {"title": "Batching", "first_slide": 7, "last_slide": 10, "summary": "s", "key_concepts": ["batching"]},
]}


@pytest.fixture
def svc(settings):
    mock = MockProvider()
    services = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    services.state.create_project("deck", title="Inference")
    with Session(services.engine) as db:
        ingest_pdf("local", "deck", pdf_bytes([f"Slide {i + 1}: KV cache grows linearly" for i in range(10)]),
                   services.storage, db)
        db.commit()
    services.mock = mock
    return services


async def test_recap_is_written_for_the_span_once_with_transfer_questions(svc):
    cur = CurriculumService(svc)
    svc.mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    svc.mock.push(reply(json.dumps(_recap_json())))
    recap = await cur.create_recap("deck", 3)
    assert recap.kind == "recap" and recap.slide_range == (0, 5) and recap.chapter_id == "ch_1"
    assert len(recap.items) == 5 and {i.kind for i in recap.items} == {"mcq", "short_answer"}
    prompt = svc.mock.requests[-1].messages[0].text
    assert "exactly 8 questions" in prompt and "NEW situation" in prompt and "[Slide 6]" in prompt
    assert "[Slide 7]" not in prompt and svc.mock.requests[-1].model == "mock-grader"
    again = await cur.create_recap("deck", 5)  # same span: no second model call
    assert again.assignment_id == recap.assignment_id and len(svc.mock.requests) == 2


async def test_recap_without_both_question_types_is_rejected(svc):
    cur = CurriculumService(svc)
    svc.mock.push(reply(json.dumps(SYLLABUS)), reply(json.dumps(_recap_json(n_mcq=5, n_open=0))))
    await cur.build_syllabus("deck")
    with pytest.raises(gen.AssignmentGenerationError, match="mcq and open-ended"):
        await cur.create_recap("deck", 0)


async def test_recap_grading_feeds_concepts_and_counts_for_mastery_only_when_the_chapter_is_done(svc):
    cur = CurriculumService(svc)
    svc.mock.push(reply(json.dumps(SYLLABUS)), reply(json.dumps(_recap_json())))
    await cur.build_syllabus("deck")
    recap = await cur.create_recap("deck", 0)
    answers = {}
    for item in recap.items:
        answers[item.id] = ItemSubmission(choice=item.correct) if item.kind == "mcq" else ItemSubmission(text="good")
    svc.mock.push(*[reply(json.dumps({"score": 1.0, "feedback": "ok"})) for _ in range(2)])
    graded = await cur.submit("deck", recap.assignment_id, Submission(answers=answers))
    assert graded.score == 1.0
    project = svc.state.get_project("local", "deck")
    chapter = project.chapter("ch_1")
    assert chapter.mastery_status == "mastered"  # 6-slide chapter: this recap was its only span
    assert {c.name for c in chapter.concepts if c.attempts} >= {"KV cache", "batching"}

    svc.mock.push(reply(json.dumps(_recap_json())))
    second = await cur.create_recap("deck", 6)  # chapter 2
    assert second.slide_range == (6, 9)
    wrong = {i.id: ItemSubmission(choice=(i.correct + 1) % 4) for i in second.items if i.kind == "mcq"}
    graded2 = await cur.submit("deck", second.assignment_id, Submission(answers=wrong))  # open answers left empty
    project = svc.state.get_project("local", "deck")
    assert graded2.score == 0
    assert {m.description for m in project.open_misconceptions if m.chapter_id == "ch_2"} <= {"ma", "mb", "mc", "md"}
    assert any(m.chapter_id == "ch_2" for m in project.open_misconceptions)
    assert project.chapter("ch_2").mastery_status == "in_progress"


def test_chapter_mastery_waits_for_every_span():
    from backend.curriculum.models import Assignment

    chapter = SyllabusNode(chapter_id="ch_1", title="t", slide_range=(0, 11))  # spans (0,5) and (6,11)
    project = ProjectState(project_id="p", syllabus=[chapter])
    first = Assignment(assignment_id="a", kind="recap", chapter_id="ch_1", slide_range=(0, 5), title="t", items=[],
                       status="graded", score=1.0, created_at="now")
    project.assignments.append(first)
    assert chapter_mastery_evidence(project, first) is None
    second = first.model_copy(update={"assignment_id": "b", "slide_range": (6, 11), "score": 0.5})
    project.assignments.append(second)
    assert chapter_mastery_evidence(project, second) == 0.75


def test_recap_api_route(settings):
    mock = MockProvider()
    services = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(services)) as client:
        r = client.post("/api/projects", files={"file": ("Deck.pdf", pdf_bytes([f"s{i}" for i in range(10)]), "application/pdf")})
        pid = r.json()["project_id"]
        assert client.post(f"/api/projects/{pid}/recap?slide=0").status_code == 409  # no outline yet
        mock.push(reply(json.dumps(SYLLABUS)), reply(json.dumps(_recap_json())))
        client.post(f"/api/projects/{pid}/syllabus")
        body = client.post(f"/api/projects/{pid}/recap?slide=2").json()
        assert body["kind"] == "recap" and body["slide_range"] == [0, 5]
        mcq = next(i for i in body["items"] if i["kind"] == "mcq")
        assert "correct" not in mcq and len(mcq["options"]) == 4
        detail = client.get(f"/api/projects/{pid}").json()
        assert detail["syllabus"][0]["recap_after"] == [5]


# --- the session writes recaps as the student nears a breakpoint ------------------


async def test_session_starts_the_recap_one_slide_before_the_break_and_only_once(svc):
    cur = CurriculumService(svc)
    svc.mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    svc.jobs.unregister("prepare_recap")  # jobs stay dispatched, so we can inspect them

    async def send(_message):
        pass

    voice = VoiceSession.start(svc, "deck", send)
    try:
        for index in (0, 1, 2, 3):  # chapter 1 spans slides 0-5: nothing yet
            await voice.on_slide(index)
        assert svc.jobs.jobs(kind="prepare_recap") == []
        await voice.on_slide(4)  # one slide before the break
        await voice.on_slide(5)
        await voice.on_slide(4)
        jobs = svc.jobs.jobs(kind="prepare_recap")
        assert len(jobs) == 1 and jobs[0].payload == {"slide_index": 4} and not jobs[0].announce
    finally:
        await voice.close()
