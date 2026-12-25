"""The lecture as one file: what goes in, that nothing in it can run or load, and that it stands alone."""

import json
import re

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.authoring import offline
from backend.authoring.offline import PlayerMissing, lecture_data, lecture_page
from backend.authoring.plan import LecturePlan
from backend.curriculum.models import Assignment, AssignmentItem
from backend.ingestion.slides import Slide
from backend.services import Services
from backend.state.models import CourseBrief, Prerequisite, ProjectState, SyllabusNode
from tests.fakes import upload_project

EVIL = "</script><script>alert(1)</script>"


@pytest.fixture
def player(tmp_path, monkeypatch):
    (tmp_path / "player.js").write_text('const a = "</script>";', encoding="utf-8")
    (tmp_path / "player.css").write_text("body{color:red}", encoding="utf-8")
    monkeypatch.setattr(offline.lecture_page, "__defaults__", (tmp_path,))
    return tmp_path


def _project() -> ProjectState:
    question = AssignmentItem(id="q1", kind="mcq", prompt="Up or down?", options=["Up", "Down", "Flat"], correct=1, explanations=["", "It falls.", ""])
    written = AssignmentItem(id="q2", kind="short_answer", prompt="Why?", rubric="because")
    return ProjectState(
        project_id="p", title=f"Bonds {EVIL}", total_slides=4, slide_notes={"0": ["Fixed payments."]},
        syllabus=[SyllabusNode(chapter_id="c1", title="One", slide_range=(0, 1)), SyllabusNode(chapter_id="c2", title="Two", slide_range=(2, 3))],
        brief=CourseBrief(hook="A 3% bond on the day a 5% one appears.", big_idea="Price moves.", prerequisites=[Prerequisite(concept="Interest", refresher="Rent for money.", check_question="What is interest?")]),
        assignments=[Assignment(assignment_id="a", kind="quick_check", slide_range=(0, 1), title="Quick check", items=[question, written], created_at="now")])


def _plan() -> LecturePlan:
    slides = [{"chapter": 1, "role": "concept", "headline": f"Claim {i}", "key_message": "k", "content": [], "visual": "", "talk_track": [f"Say {i}."],
               "check_question": f"Ask {i}?", "check_answer": f"Answer {i}." if i else ""} for i in range(4)]
    return LecturePlan.model_validate({"title": "Bonds", "chapters": [{"title": "One"}, {"title": "Two"}], "slides": slides})


def _slides(*indices: int) -> list[Slide]:
    return [Slide(index=i, text=f"Text {i}\nmore", image_key=f"{i}.png") for i in indices]


def test_everything_a_lesson_needs_is_in_it():
    data = lecture_data(_project(), _slides(0, 1, 3), _plan(), lambda i: {"headline": f"H{i}"} if i else None, lambda s: b"png")
    first, second, last = data["slides"]
    assert first["image"].startswith("data:image/png;base64,") and first["spec"] is None and second["image"] is None and second["spec"] == {"headline": "H1"}
    assert first["say"] == ["Say 0."] and first["ask"] == "" and (last["ask"], last["answer"]) == ("Ask 3?", "Answer 3.")  # a question without an answer is no use alone
    assert first["notes"] == ["Fixed payments."]
    assert [c["prompt"] for c in second["checks"]] == ["Up or down?"] and second["checks"][0]["correct"] == 1
    assert data["chapters"] == [{"title": "One", "first": 0, "last": 1}, {"title": "Two", "first": 2, "last": 2}]  # slide 3 was never built
    assert data["before"][0]["ask"] == "What is interest?" and data["hook"]


def test_the_page_stands_alone_and_nothing_breaks_out_of_it(player):
    page = lecture_page(lecture_data(_project(), _slides(0), None, lambda i: None, lambda s: b"png"))
    assert page.count("<script") == 2 and page.count("</script>") == 2 and "alert(1)</script>" not in page
    inside = re.search(r"id='lecture'>(.*?)</script>", page, re.S)
    assert EVIL in json.loads(inside[1])["title"] and json.loads(inside[1])["slides"][0]["headline"] == "Text 0"


def test_download(settings, player):
    svc = Services.from_settings(settings)
    client = TestClient(create_app(svc))
    pid = upload_project(client, ["Prefill", "Decode"], name="Serving.pdf")
    got = client.get(f"/api/projects/{pid}/export/lesson.html")
    assert got.status_code == 200 and "Serving" in got.headers["content-disposition"] and "Prefill" in got.text
    assert client.get("/api/projects/none/export/lesson.html").status_code == 404
    (player / "player.js").unlink()
    assert client.get(f"/api/projects/{pid}/export/lesson.html").status_code == 503
    with pytest.raises(PlayerMissing):
        lecture_page({"title": "x"}, player)
