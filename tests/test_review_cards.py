"""Review cards: built from slide checks and graded misses, stored with dedupe, served by the API, exported to Anki."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from backend.api.app import create_app
from backend.authoring.pipeline import chapters_from_plan
from backend.authoring.plan import LecturePlan
from backend.curriculum.anki import anki_tsv, card_tags
from backend.curriculum.models import Answer, Assignment, AssignmentItem, Blank, ItemGrade
from backend.curriculum.review import CardDraft, ReviewStore, cards_from_graded, cards_from_plan
from backend.curriculum.service import CurriculumService, ItemSubmission, Submission
from backend.db.models import ReviewCardRecord
from backend.ingestion import ingest_pdf
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from tests.fakes import FakeSTT, FakeTTS, pdf_bytes, upload_project
from tests.test_authoring import PLAN, _client, _fake_factory, model
from tests.test_recaps import SYLLABUS, _recap_json

pytestmark = pytest.mark.anyio

NOW = datetime(2027, 1, 10, 9, 0, tzinfo=timezone.utc)  # store tests pass their own clock
USER = "local"


def days(n: float) -> timedelta:
    return timedelta(days=n)


def real_now() -> datetime:
    return datetime.now(timezone.utc)  # API tests: the endpoints read the real clock


def draft(project_id="p1", ref="slide:0", front="Q?", back="A.", concept="KV cache", chapter="ch_1"):
    return CardDraft(project_id, chapter, concept, front, back, "slide_check", ref)


@pytest.fixture
def services(settings):
    mock = MockProvider()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    svc.mock = mock
    return svc


# --- builders ----------------------------------------------------------------------


def test_cards_from_plan_one_per_checked_slide_with_chapter_and_context():
    plan = LecturePlan.model_validate(PLAN)
    syllabus = chapters_from_plan(plan, "math")
    cards = cards_from_plan("p1", plan, syllabus)
    assert len(cards) == 8
    first = cards[0]
    assert first.source == "slide_check" and first.source_ref == "slide:0"
    assert first.front == "Why caches pay off: q1?" and first.back == "a1"
    assert PLAN["slides"][0]["headline"] not in first.front  # the slide's claim would give the answer away
    assert first.chapter_id == "ch_1" and first.concept == "Why caches pay off"
    assert cards[5].chapter_id == "ch_2" and cards[5].concept == "How caches fail"


def test_cards_from_plan_skips_slides_without_a_check_pair():
    slides = [dict(s) for s in PLAN["slides"]]
    slides[1]["check_question"] = "  "
    slides[2]["check_answer"] = ""
    plan = LecturePlan.model_validate(dict(PLAN, slides=slides))
    refs = [c.source_ref for c in cards_from_plan("p1", plan, chapters_from_plan(plan, "math"))]
    assert "slide:1" not in refs and "slide:2" not in refs and len(refs) == 6


def test_cards_from_plan_without_outline_has_no_chapter():
    plan = LecturePlan.model_validate(PLAN)
    cards = cards_from_plan("p1", plan, [])
    assert cards[0].chapter_id is None and cards[0].concept == "Why caches pay off"


def _item(**overrides) -> AssignmentItem:
    data = dict(id="q1", kind="mcq", prompt="A cache with 30% hit rate and miss cost 10x hit...", concept="hit rate",
                options=["Always faster", "Slower", "Same", "Depends on TTL"], correct=1,
                explanations=["Ignores miss cost", "Below break-even", "Not equal", "TTL is irrelevant here"],
                option_misconceptions=["any cache is faster", "", "costs cancel", "TTL sets speed"])
    data.update(overrides)
    return AssignmentItem(**data)


def _graded(kind="recap", items=(), verdicts=None):
    verdicts = verdicts or {}
    grades = [ItemGrade(item_id=i.id, score=0 if verdicts.get(i.id, "incorrect") != "correct" else 1,
                        verdict=verdicts.get(i.id, "incorrect"), feedback="f") for i in items]
    return Assignment(assignment_id="rcp_1", kind=kind, chapter_id=None if kind == "final_exam" else "ch_1",
                      title="t", items=list(items), status="graded", answers={i.id: Answer(choice=0) for i in items},
                      grades=grades, score=0.0, created_at="now")


def test_cards_from_graded_cover_each_miss_with_the_right_back():
    mcq = _item()
    short = AssignmentItem(id="q2", kind="short_answer", prompt="Explain the break-even hit rate.", rubric="Mentions miss cost and hit cost")
    fill = AssignmentItem(id="q3", kind="fill_blank", prompt="Complete the rule.", template="The ___ rate is ___",
                          blanks=[Blank(id="a", answer="hit"), Blank(id="b", answer="break-even")])
    board = AssignmentItem(id="q4", kind="whiteboard", prompt="Sketch the miss path.", rubric="shows the miss path")
    assignment = _graded(items=[mcq, short, fill, board], verdicts={"q1": "incorrect", "q2": "partial", "q3": "incorrect", "q4": "correct"})
    cards = cards_from_graded("p1", assignment)
    assert [c.source_ref for c in cards] == ["rcp_1:q1", "rcp_1:q2", "rcp_1:q3"]  # the correct whiteboard makes no card
    mcq_card, short_card, fill_card = cards
    assert mcq_card.source == "recap_miss" and mcq_card.chapter_id == "ch_1" and mcq_card.concept == "hit rate"
    assert mcq_card.front.endswith("A) Always faster\nB) Slower\nC) Same\nD) Depends on TTL")
    assert mcq_card.back == "B) Slower\nBelow break-even"
    assert short_card.back == "Mentions miss cost and hit cost" and short_card.front == "Explain the break-even hit rate."
    assert fill_card.back == "The hit rate is break-even" and "___" not in fill_card.back


@pytest.mark.parametrize("kind, source, chapter", [("checkpoint", "checkpoint_miss", "ch_1"), ("final_exam", "exam_miss", None)])
def test_miss_source_follows_the_assignment_kind(kind, source, chapter):
    item = _item()
    cards = cards_from_graded("p1", _graded(kind=kind, items=[item]))
    assert len(cards) == 1 and cards[0].source == source and cards[0].chapter_id == chapter


def test_correct_items_make_no_cards():
    item = _item()
    assert cards_from_graded("p1", _graded(items=[item], verdicts={"q1": "correct"})) == []


# --- store ---------------------------------------------------------------------------


def test_store_dedupes_on_source_ref_and_orders_due_cards_oldest_first(engine):
    store = ReviewStore(engine)
    assert store.add_cards(USER, [draft(ref="slide:1", front="late")], NOW - days(1)) == 1  # due NOW
    assert store.add_cards(USER, [draft(ref="slide:0", front="early")], NOW - days(3)) == 1  # due NOW - 2 days
    assert store.add_cards(USER, [draft(ref="slide:0", front="again")], NOW - days(3)) == 0  # same project and ref
    assert store.add_cards(USER, [draft(project_id="p2", ref="slide:0")], NOW - days(3)) == 1  # another project

    due = store.due(USER, "p1", NOW, 10)
    assert [c.front for c in due] == ["early", "late"]
    assert [c.front for c in store.due(USER, "p1", NOW, 1)] == ["early"]
    assert store.due_count(USER, "p1", NOW) == 2
    assert store.due_count(USER, None, NOW) == 3
    assert store.due(USER, "p1", NOW - days(5), 10) == []
    assert store.counts_by_project(USER, NOW) == {"p1": 2, "p2": 1}


def test_grade_reschedules_and_suspended_cards_are_not_due(engine):
    store = ReviewStore(engine)
    store.add_cards(USER, [draft()], NOW - days(2))
    card = store.due(USER, "p1", NOW, 10)[0]
    graded = store.grade(USER, card.card_id, "good", NOW)
    assert graded.reps == 1 and graded.interval_days == 1 and graded.last_reviewed_at == "2027-01-10T09:00:00+00:00"
    assert graded.due_at == "2027-01-11T09:00:00+00:00"
    assert store.due(USER, "p1", NOW, 10) == []
    assert store.grade(USER, "nope", "good", NOW) is None

    with Session(engine) as db:
        row = db.get(ReviewCardRecord, (USER, card.card_id))
        row.suspended = True
        db.add(row)
        db.commit()
    assert store.due(USER, "p1", NOW + days(2), 10) == []  # would be due tomorrow if it were not suspended


def test_delete_project_removes_its_cards(engine):
    store = ReviewStore(engine)
    store.add_cards(USER, [draft(), draft(ref="slide:1")], NOW - days(2))
    store.add_cards(USER, [draft(project_id="p2")], NOW - days(2))
    assert store.delete_project(USER, "p1") == 2
    assert store.all_for_project(USER, "p1") == [] and len(store.all_for_project(USER, "p2")) == 1


# --- Anki export -------------------------------------------------------------------


def test_anki_export_escapes_fields_and_writes_the_header():
    cards = [draft(front="Why <b>cache</b> & \"x\"\nline two", back="tab\there", concept="Batch & Cache!")]
    text = anki_tsv(cards)
    lines = text.splitlines()
    assert lines[:3] == ["#separator:tab", "#html:true", "#tags column:3"]
    front, back, tags = lines[3].split("\t")
    assert front == 'Why &lt;b&gt;cache&lt;/b&gt; &amp; "x"<br>line two'
    assert back == "tab here"
    assert tags == "socratic::p1 socratic::batch-cache"
    assert text.endswith("\n")


def test_anki_tags_drop_an_empty_concept():
    assert card_tags("p1", "  ") == "socratic::p1"


# --- API -----------------------------------------------------------------------------


def _api(services):
    return TestClient(create_app(services))


def test_due_endpoint_sends_backs_previews_and_counts(services):
    with _api(services) as client:
        pid = upload_project(client, [f"s{i}" for i in range(3)], "Deck.pdf")
        services.reviews.add_cards(USER, [draft(project_id=pid, ref="slide:0", front="What?", back="Answer.")], real_now() - days(2))
        services.reviews.add_cards(USER, [draft(project_id=pid, ref="slide:1", front="Later?")], real_now() + days(9))
        body = client.get("/api/review/due", params={"project_id": pid}).json()
    assert body["due_count"] == 1 and len(body["cards"]) == 1
    card = body["cards"][0]
    assert card["front"] == "What?" and card["back"] == "Answer." and card["source"] == "slide_check"
    assert card["project_title"] == "Deck" and card["project_id"] == pid
    assert card["previews"] == {"again": "10m", "hard": "1d", "good": "1d", "easy": "4d"}


def test_due_limit_and_unknown_project(services):
    with _api(services) as client:
        pid = upload_project(client, ["a", "b"], "Deck.pdf")
        services.reviews.add_cards(USER, [draft(project_id=pid, ref=f"slide:{i}") for i in range(3)], real_now() - days(2))
        body = client.get("/api/review/due", params={"limit": 2}).json()
        assert len(body["cards"]) == 2 and body["due_count"] == 3
        assert client.get("/api/review/due", params={"limit": 0}).status_code == 422
        assert client.get("/api/review/due", params={"project_id": "nope"}).status_code == 404


def test_grade_endpoint_reschedules_and_validates(services):
    with _api(services) as client:
        pid = upload_project(client, ["a"], "Deck.pdf")
        services.reviews.add_cards(USER, [draft(project_id=pid)], real_now() - days(2))
        card_id = services.reviews.due(USER, pid, real_now(), 5)[0].card_id
        assert client.post(f"/api/review/cards/{card_id}/grade", json={"rating": "maybe"}).status_code == 422
        assert client.post("/api/review/cards/missing/grade", json={"rating": "good"}).status_code == 404
        updated = client.post(f"/api/review/cards/{card_id}/grade", json={"rating": "easy"}).json()
        assert updated["reps"] == 1 and updated["interval_days"] == 4 and updated["ease"] == pytest.approx(2.65)
        assert updated["due_at"] > real_now().isoformat(timespec="seconds")
        assert updated["back"] == "A."


def test_summary_endpoint_counts_due_cards_per_project(services):
    with _api(services) as client:
        assert client.get("/api/review/summary").json() == {"due_total": 0, "by_project": {}}
        pid = upload_project(client, ["a"], "Deck.pdf")
        services.reviews.add_cards(USER, [draft(project_id=pid), draft(project_id=pid, ref="slide:1")], real_now() - days(2))
        summary = client.get("/api/review/summary").json()
    assert summary == {"due_total": 2, "by_project": {pid: 2}}


def test_anki_endpoint_serves_an_attachment(services):
    with _api(services) as client:
        pid = upload_project(client, ["a"], "Deck.pdf")
        services.reviews.add_cards(USER, [draft(project_id=pid, front="Q <x>", back="A & B")], NOW)
        r = client.get(f"/api/projects/{pid}/export/anki.tsv")
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/tab-separated-values")
        assert r.headers["content-disposition"] == 'attachment; filename="Deck-anki.tsv"'
        assert r.text.splitlines()[3] == f"Q &lt;x&gt;\tA &amp; B\tsocratic::{pid} socratic::kv-cache"
        assert client.get("/api/projects/nope/export/anki.tsv").status_code == 404


# --- hooks: generated decks, graded recaps, failures never fail the caller ------------


@pytest.fixture
def mock():
    m = MockProvider()
    m.push(*([model] * 64))
    return m


def test_generated_deck_creates_a_card_per_slide_check(settings, mock):
    svc, client = _client(settings, mock, _fake_factory())
    with client:
        gid = client.post("/api/projects/generate", json={"prompt": "caching", "depth": "implementation",
                                                          "length": "short"}).json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        pid = client.get(f"/api/generations/{gid}").json()["project_id"]
        cards = svc.reviews.all_for_project(USER, pid)
        assert len(cards) == 8 and {c.source for c in cards} == {"slide_check"}
        assert {c.source_ref for c in cards} == {f"slide:{i}" for i in range(8)}
        assert {c.chapter_id for c in cards} == {"ch_1", "ch_2"}
        assert next(c for c in cards if c.source_ref == "slide:0").back == "a1"
        assert client.delete(f"/api/projects/{pid}").status_code in (200, 204)
        assert svc.reviews.all_for_project(USER, pid) == []


def test_card_creation_failure_does_not_fail_generation(settings, mock, monkeypatch, caplog):
    svc, client = _client(settings, mock, _fake_factory())

    def broken(*_args, **_kwargs):
        raise RuntimeError("disk full")

    monkeypatch.setattr(svc.reviews, "add_cards", broken)
    with client, caplog.at_level(logging.ERROR):
        gid = client.post("/api/projects/generate", json={"prompt": "caching", "length": "short"}).json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
    assert status["stage"] == "done" and status["project_id"]
    assert "review cards" in caplog.text


@pytest.fixture
def recap_svc(settings):
    mock = MockProvider()
    services = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    services.state.create_project("deck", title="Inference")
    with Session(services.engine) as db:
        ingest_pdf("local", "deck", pdf_bytes([f"Slide {i + 1}: KV cache grows linearly" for i in range(10)]),
                   services.storage, db)
        db.commit()
    services.mock = mock
    return services


async def _recap_with(svc, answers_for):
    cur = CurriculumService(svc)
    svc.mock.push(reply(json.dumps(SYLLABUS)), reply(json.dumps(_recap_json())))
    await cur.build_syllabus("deck")
    recap = await cur.create_recap("deck", 0)
    answers = answers_for(recap)
    return cur, recap, answers


async def test_graded_recap_leaves_a_card_for_each_miss(recap_svc):
    def answers(recap):
        out = {}
        for i, item in enumerate(recap.items):
            if item.kind == "mcq":
                out[item.id] = ItemSubmission(choice=(item.correct + 1) % 4 if i else item.correct)  # first one right
            else:
                out[item.id] = ItemSubmission(text="guess")
        return out

    cur, recap, submitted = await _recap_with(recap_svc, answers)
    recap_svc.mock.push(*[reply(json.dumps({"score": 0.0, "feedback": "no"})) for _ in range(2)])
    graded = await cur.submit("deck", recap.assignment_id, Submission(answers=submitted))
    cards = recap_svc.reviews.all_for_project(USER, "deck")
    missed = {item.id for item in recap.items[1:]}  # the first mcq was answered correctly
    assert {c.source_ref for c in cards} == {f"{recap.assignment_id}:{item_id}" for item_id in missed}
    assert {c.source for c in cards} == {"recap_miss"} and graded.score is not None


async def test_failed_card_creation_does_not_fail_grading(recap_svc, monkeypatch):
    def answers(recap):
        return {item.id: ItemSubmission(choice=item.correct) if item.kind == "mcq" else ItemSubmission(text="x")
                for item in recap.items}

    cur, recap, submitted = await _recap_with(recap_svc, answers)
    def broken(*_args, **_kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(recap_svc.reviews, "add_cards", broken)
    recap_svc.mock.push(*[reply(json.dumps({"score": 1.0, "feedback": "ok"})) for _ in range(2)])
    graded = await cur.submit("deck", recap.assignment_id, Submission(answers=submitted))
    assert graded.status == "graded" and graded.score == 1.0
    assert recap_svc.reviews.all_for_project(USER, "deck") == []
