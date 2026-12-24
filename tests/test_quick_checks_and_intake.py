"""One-question checks inside the conversation, and the conversation before a lecture is built."""

from __future__ import annotations

import json
import random

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.authoring.plan_prompts import MAX_REQUEST_CHARS, outline_prompt, request_with_student
from backend.curriculum.assignments import shuffle_options
from backend.curriculum.intake import MAX_QUESTIONS, IntakeTurn, next_step
from backend.curriculum.models import AssignmentItem
from backend.curriculum.progress import MIN_QUICK_CHECKS_FOR_MASTERY, chapter_mastery_evidence
from backend.curriculum.service import CurriculumError, CurriculumService, ItemSubmission, Submission
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SyllabusNode
from tests.fakes import FakeSTT, FakeTTS, upload_project

pytestmark = pytest.mark.anyio

PAGES = [f"Slide {n}: KV cache fact {n}" for n in range(1, 9)]
MCQ = json.dumps({"title": "Quick check", "items": [{
    "kind": "mcq", "prompt": "A prompt doubles from 1k to 2k tokens. What happens to the cache?", "difficulty": 1,
    "concept": "KV cache", "rubric": "", "options": ["It doubles", "It quadruples", "Nothing"], "correct": 0,
    "explanations": ["One entry per token.", "Attention compute grows that way, memory doesn't.", "It stores every token."],
    "option_misconceptions": ["", "Cache memory grows quadratically with length", ""],
}]})


@pytest.fixture
def app(settings, engine, storage):
    mock = MockProvider()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(svc)) as client:
        yield client, svc, mock


def _deck(client, svc, chapters=((0, 3), (4, 7))) -> str:
    pid = upload_project(client, PAGES)
    nodes = [SyllabusNode(chapter_id=f"ch_{n}", title=f"Chapter {n}", slide_range=r, key_concepts=["KV cache"])
             for n, r in enumerate(chapters, start=1)]
    svc.state.update_project("local", pid, lambda p: setattr(p, "syllabus", nodes))
    return pid


# --- quick checks -----------------------------------------------------------------


def test_quick_check_hides_the_answer_then_grades_without_a_model_call(app):
    client, svc, mock = app
    pid = _deck(client, svc)
    mock.script = [reply(MCQ)]
    before = len(mock.requests)
    check = client.post(f"/api/projects/{pid}/quick-check", params={"slide": 2, "since": 0}).json()
    assert check["kind"] == "quick_check" and check["slide_range"] == [0, 2] and len(check["items"]) == 1
    assert "correct" not in check["items"][0] and "explanations" not in check["items"][0]
    graded = client.post(f"/api/projects/{pid}/assignments/{check['assignment_id']}/submit",
                         json={"answers": {"q1": {"choice": check["items"][0]["options"].index("It quadruples")}}}).json()
    item = graded["items"][0]
    assert graded["grades"][0]["verdict"] == "incorrect" and item["options"][item["correct"]] == "It doubles"
    assert len(mock.requests) == before + 1  # writing it was the only call
    project = svc.state.get_project("local", pid)
    assert "quadratically" in project.open_misconceptions[0].description
    assert project.chapter("ch_1").mastery_status == "in_progress"


def test_the_same_span_returns_the_same_card(app):
    client, svc, mock = app
    pid = _deck(client, svc)
    mock.script = [reply(MCQ)]
    first = client.post(f"/api/projects/{pid}/quick-check", params={"slide": 1}).json()
    again = client.post(f"/api/projects/{pid}/quick-check", params={"slide": 1}).json()
    assert first["assignment_id"] == again["assignment_id"]


async def test_asking_for_another_question_writes_one_only_after_the_last_was_answered(app):
    client, svc, mock = app
    pid = _deck(client, svc)
    service = CurriculumService(svc)
    mock.script = [reply(MCQ), reply(MCQ)]
    first = await service.create_quick_check(pid, 1, since=0)
    assert (await service.create_quick_check(pid, 1, since=0, fresh=True)).assignment_id == first.assignment_id
    await service.submit(pid, first.assignment_id, Submission(answers={"q1": ItemSubmission(choice=0)}))
    assert (await service.create_quick_check(pid, 1, since=0, fresh=True)).assignment_id != first.assignment_id


async def test_a_check_stays_inside_its_chapter_and_the_deck(app):
    client, svc, mock = app
    pid = _deck(client, svc)
    mock.script = [reply(MCQ)]
    service = CurriculumService(svc)
    check = await service.create_quick_check(pid, 5, since=1)
    assert check.slide_range == (4, 5) and check.chapter_id == "ch_2"
    with pytest.raises(CurriculumError):
        await service.create_quick_check(pid, 99, since=0)


async def test_works_on_a_deck_without_an_outline(app):
    client, svc, mock = app
    pid = upload_project(client, PAGES)
    mock.script = [reply(MCQ)]
    check = await CurriculumService(svc).create_quick_check(pid, 3, since=2)
    assert check.chapter_id is None and check.slide_range == (2, 3)


async def test_single_questions_only_count_towards_mastery_together(app):
    client, svc, mock = app
    pid = _deck(client, svc)
    service = CurriculumService(svc)
    for n in range(MIN_QUICK_CHECKS_FOR_MASTERY):
        mock.script = [reply(MCQ)]
        mock_check = await service.create_quick_check(pid, n, since=n)
        answer = ItemSubmission(choice=mock_check.items[0].correct)
        graded = await service.submit(pid, mock_check.assignment_id, Submission(answers={"q1": answer}))
        evidence = chapter_mastery_evidence(svc.state.get_project("local", pid), graded)
        assert evidence == (1.0 if n == MIN_QUICK_CHECKS_FOR_MASTERY - 1 else None)
    assert svc.state.get_project("local", pid).chapter("ch_1").mastery_status == "mastered"


# --- intake -------------------------------------------------------------------------


def _step(**over) -> str:
    return json.dumps({"done": False, "question": "", "choices": [], "student": "", "plan": "",
                       "depth": "implementation", "length": "short", **over})


async def test_intake_asks_then_finishes(settings):
    mock = MockProvider(script=[
        reply(_step(question="What do you want this for?", choices=["Work", " ", "Curiosity"], student="leak")),
        reply(_step(done=True, student="Knows attention. Thinks the cache is quadratic.", plan="I'll skip attention.")),
    ])
    router = ModelRouter(settings, {"mock": mock})
    first = await next_step(router, "KV caching", "", [])
    assert not first.done and first.choices == ["Work", "Curiosity"] and first.student == ""
    last = await next_step(router, "KV caching", "", [IntakeTurn(question=first.question, answer="Work")])
    assert last.done and "quadratic" in last.student and last.question == ""


async def test_intake_always_ends_at_the_limit(settings):
    mock = MockProvider(script=[reply(_step(question="One more?"))])
    turns = [IntakeTurn(question=f"Q{n}", answer=f"A{n}") for n in range(MAX_QUESTIONS)]
    step = await next_step(ModelRouter(settings, {"mock": mock}), "x", "", turns)
    assert step.done and "A0" in step.student  # falls back to the student's own words


def test_intake_route_needs_a_topic(app):
    client, _, mock = app
    assert client.post("/api/intake", json={"prompt": " "}).status_code == 422
    mock.script = [reply(_step(question="Why?"))]
    assert client.post("/api/intake", json={"prompt": "bond duration"}).json()["question"] == "Why?"


def test_the_student_reaches_the_planner_even_behind_a_long_request():
    request = request_with_student("x" * (MAX_REQUEST_CHARS * 2), "Knows matrices.")
    assert "Knows matrices." in outline_prompt(request, "", "intuition", "short")
    assert request_with_student("topic", "  ") == "topic"


def test_shuffled_options_keep_their_explanations_and_the_right_answer():
    item = AssignmentItem(id="q1", kind="mcq", prompt="?", options=["right", "b", "c", "d"], correct=0,
                          explanations=["why right", "why b", "why c", "why d"],
                          option_misconceptions=["", "belief b", "belief c", "belief d"])
    positions = set()
    for seed in range(40):
        mixed = shuffle_options(item, random.Random(seed))
        positions.add(mixed.correct)
        assert mixed.options[mixed.correct] == "right" and mixed.option_misconceptions[mixed.correct] == ""
        assert [f"why {o}" for o in mixed.options] == mixed.explanations
    assert positions == {0, 1, 2, 3}
