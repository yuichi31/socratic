"""Extra slides: a slide the professor makes mid-session, after a deck slide ("show me another worked example").

Offline like the other authoring tests: the model is a ``MockProvider`` with scripted replies (consumed in
order) and the browser is ``ScriptedRenderer``. The deck is a real saved deck, built the same way the
authoring tests build one, so the extra goes through the same plan, author, render, review path.
"""

from __future__ import annotations

import asyncio
import json

import pytest
from sqlmodel import Session

from backend.agents.tools import MAKE_SLIDE, ToolExecutor, tool_definitions
from backend.api.projects import ExtraSlideInfo
from backend.authoring.design import page_html
from backend.authoring.spec import SlideSpec
from backend.authoring.extra_slides import create_extra_slide
from backend.authoring.extras import extra_prompt, insert_extra, plan_extra_slide, plan_from_project
from backend.authoring.persist import extra_key, load_plan, plan_key, save_deck
from backend.authoring.pipeline import build_deck, build_one_slide
from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.authoring.plan_prompts import HEADLINE_MAX_CHARS
from backend.authoring.render import RendererUnavailable
from backend.authoring.slide_build import slide_page
from backend.ingestion.slides import Slide
from backend.jobs import JobContext, JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, ToolCallPart
from backend.services import Services
from backend.state.models import CourseBrief, ExtraSlide, Prerequisite, ProjectState, SessionState, SyllabusNode
from backend.voice import protocol as p
from backend.voice.session import VoiceSession
from backend.workers.extra_slide import make_slide
from tests.fakes import FakeSTT, FakeTTS, slide_json
from tests.test_authoring import PLAN, _client, model
from tests.test_quality_redo import ScriptedRenderer, _generate, _review, _slide, _scripted_factory

DECK_SLIDES = len(PLAN["slides"])
PNG_MAGIC = b"\x89PNG"
EXTRA_PLAN = {
    "role": "concept",
    "headline": "A put adds one key to the hash table",
    "key_message": "A put is one hash and one write.",
    "content": ["Hash the key to a bucket", "Write the value into that bucket"],
    "visual": "a flow of three boxes",
    "talk_track": ["Follow the key with me."],
    "check_question": "Where does the value land?",
    "check_answer": "In the bucket the hash picks.",
    "misconception": "A put scans the whole table.",
}


def _services(settings, mock, renderer_factory=None) -> Services:
    return Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(),
                                  tts=FakeTTS(), renderer_factory=renderer_factory)


async def _saved_deck(svc: Services, mock: MockProvider) -> str:
    mock.push(*([model] * 64))
    deck = await build_deck(svc.router, ScriptedRenderer(), prompt="caching", length="short")
    svc.state.create_project("deck", title="Caching", total_slides=len(deck.slides))
    with Session(svc.engine) as db:
        save_deck("local", "deck", deck, svc.storage, db)
        db.commit()
    return "deck"


def _extra_script(plan: dict = EXTRA_PLAN) -> list:
    """The three calls one extra slide makes: plan, author, vision review (no repair: the page is clean)."""
    return [
        reply(json.dumps(plan)),
        reply(slide_json("A put")),
        _review(True),
    ]


def _script_extra(mock: MockProvider, plan: dict = EXTRA_PLAN) -> None:
    mock.script[:] = _extra_script(plan)


def _extra_requests(mock: MockProvider) -> list[str]:
    return [r.messages[0].text for r in mock.requests if "The student asked to see" in r.messages[0].text]


# --- planning (pure) -----------------------------------------------------------


def test_plan_from_project_takes_headlines_points_and_chapters_from_the_deck():
    project = ProjectState(
        project_id="p", title="Locks", total_slides=4,
        brief=CourseBrief(audience="OS students", big_idea="A lock serialises access", why="Races corrupt data",
                          hook="Two threads", prerequisites=[Prerequisite(concept="threads", check_question="?")],
                          objectives=["Explain a mutex"]),
        syllabus=[
            SyllabusNode(chapter_id="ch_1", title="Basics", slide_range=(0, 1), why="w", key_concepts=["mutex"]),
            SyllabusNode(chapter_id="ch_2", title="Deadlock", slide_range=(2, 3)),
        ],
    )
    slides = [
        Slide(0, "Locks serialise access\nOne holder at a time\nThe rest wait", "k0"),
        Slide(1, "", "k1"),
        Slide(2, "Deadlock needs four conditions", "k2"),
        Slide(3, "x" * 200, "k3"),
    ]
    plan = plan_from_project(project, slides)

    assert [s.chapter for s in plan.slides] == [1, 1, 2, 2]
    assert plan.slides[0].headline == "Locks serialise access"
    assert plan.slides[0].content == ["One holder at a time", "The rest wait"]
    assert plan.slides[1].headline == "Slide 2" and plan.slides[1].content == []
    assert len(plan.slides[3].headline) == HEADLINE_MAX_CHARS
    assert [c.title for c in plan.chapters] == ["Basics", "Deadlock"]
    assert plan.title == "Locks" and plan.short_title == "Locks"
    assert plan.audience == "OS students" and plan.objectives == ["Explain a mutex"]
    assert plan.prerequisites[0].concept == "threads"


def test_plan_from_project_without_brief_or_syllabus_has_one_chapter():
    plan = plan_from_project(ProjectState(project_id="p"), [Slide(0, "Only slide", "k")])
    assert plan.title == "p" and len(plan.chapters) == 1
    assert plan.slides[0].chapter == 1 and plan.audience == "" and plan.prerequisites == []


def test_insert_extra_places_the_slide_after_its_parent_and_leaves_the_plan_alone():
    plan = LecturePlan.model_validate(PLAN)
    extra = PlannedSlide(role="worked_example", headline="A worked put", chapter=99, recap_after=True)
    extended = insert_extra(plan, 2, extra)

    assert len(extended.slides) == len(plan.slides) + 1 and len(plan.slides) == DECK_SLIDES
    assert extended.slides[3].headline == "A worked put"
    assert extended.slides[3].chapter == plan.slides[2].chapter and extended.slides[3].recap_after is False
    assert [s.headline for s in extended.slides[:3]] == [s.headline for s in plan.slides[:3]]


def test_extra_prompt_marks_the_parent_slide_and_carries_the_request():
    plan = LecturePlan.model_validate(PLAN)
    text = extra_prompt(plan, 2, "  show another worked example with a put ")

    assert 'Their words: "show another worked example with a put"' in text
    assert "SLIDE IT FOLLOWS (slide 3)" in text
    assert ">> 3. [" in text and "   4. [" in text
    assert f"at most {HEADLINE_MAX_CHARS} characters" in text  # the planner's own rules, shared not copied
    assert "- content:" in text and "- visual:" in text


def test_page_label_replaces_the_counter_and_is_escaped():
    plan = LecturePlan.model_validate(PLAN)
    plain = slide_page(plan, 1, SlideSpec(headline="x"))
    assert f"<span>2 / {DECK_SLIDES}</span>" in plain
    assert slide_page(plan, 1, SlideSpec(headline="x"), None) == plain

    labelled = slide_page(plan, 1, SlideSpec(headline="x"), "Extra · after 2")
    assert "<span>Extra · after 2</span>" in labelled and f"2 / {DECK_SLIDES}" not in labelled
    assert "<span>a&lt;b</span>" in page_html("", deck_title="d", chapter="", index=0, total=1, label="a<b")


@pytest.mark.anyio
async def test_a_built_extra_slide_carries_its_label_into_the_page(settings):
    mock = MockProvider()
    mock.push(_slide("clean"), _review(True))
    renderer = ScriptedRenderer()
    plan = LecturePlan.model_validate(PLAN)
    built = await build_one_slide(ModelRouter(settings, {"mock": mock}), renderer, plan, 0,
                                  page_label="Extra · after 1")
    assert "Extra · after 1" in renderer.pages[-1] and "1 / 8" not in renderer.pages[-1]
    assert built.spec["headline"] == "clean" and "clean" in built.html


@pytest.mark.anyio
async def test_planned_headline_is_clipped_to_the_planner_limit(settings):
    mock = MockProvider()
    mock.script[:] = [reply(json.dumps({**EXTRA_PLAN, "headline": "word " * 40}))]
    planned = await plan_extra_slide(ModelRouter(settings, {"mock": mock}), LecturePlan.model_validate(PLAN), 1,
                                     "show a put")
    assert 0 < len(planned.headline) <= HEADLINE_MAX_CHARS


# --- the service: plan, build, store, record -----------------------------------


@pytest.mark.anyio
async def test_extra_is_planned_from_the_marked_outline_and_stored_beside_the_deck(settings):
    mock = MockProvider()
    svc = _services(settings, mock)
    pid = await _saved_deck(svc, mock)
    deck_before = [(s.index, s.text, s.image_key) for s in svc.slides.list("local", pid)]
    _script_extra(mock)

    extra = await create_extra_slide(svc, "local", pid, 2, "show another worked example with a put",
                                     ScriptedRenderer())

    (planned,) = _extra_requests(mock)
    assert 'Their words: "show another worked example with a put"' in planned
    assert "SLIDE IT FOLLOWS (slide 3)" in planned and ">> 3. [" in planned
    assert extra.after_index == 2 and extra.title == EXTRA_PLAN["headline"] and extra.role == "concept"
    assert extra.teaching_notes.startswith("Role: concept.")
    assert svc.storage.load_bytes(extra.image_key).startswith(PNG_MAGIC)
    assert "Extra · after 3" in svc.storage.load_bytes(extra.html_key).decode("utf-8")
    assert extra.image_key == extra_key("local", pid, extra.extra_id, "png")

    project = svc.state.get_project("local", pid)
    assert [e.extra_id for e in project.extra_slides] == [extra.extra_id]
    assert [(s.index, s.text, s.image_key) for s in svc.slides.list("local", pid)] == deck_before


@pytest.mark.anyio
async def test_extra_works_for_an_uploaded_deck_without_a_saved_plan(settings):
    mock = MockProvider()
    svc = _services(settings, mock)
    pid = await _saved_deck(svc, mock)
    svc.storage.delete(plan_key("local", pid))
    assert load_plan(svc.storage, "local", pid) is None
    _script_extra(mock)

    extra = await create_extra_slide(svc, "local", pid, 0, "a worked example", ScriptedRenderer())

    (planned,) = _extra_requests(mock)
    assert "DECK: Caching" in planned and ">> 1. [concept] slide text" in planned
    assert extra.after_index == 0


@pytest.mark.anyio
async def test_extra_after_a_missing_slide_is_refused_before_any_model_call(settings):
    mock = MockProvider()
    svc = _services(settings, mock)
    pid = await _saved_deck(svc, mock)
    with pytest.raises(ValueError, match="out of range"):
        await create_extra_slide(svc, "local", pid, DECK_SLIDES + 3, "anything", ScriptedRenderer())
    assert _extra_requests(mock) == [] and svc.state.get_project("local", pid).extra_slides == []


# --- the tutor's make_slide tool and its worker ---------------------------------


def test_make_slide_tool_dispatches_after_the_current_slide_by_default():
    jobs = JobRegistry()
    executor = ToolExecutor(jobs)
    session = SessionState(session_id="sess_1", project_id="deck", current_slide_index=4)
    project = ProjectState(project_id="deck", total_slides=10)

    out = executor.execute(ToolCallPart(id="c1", name=MAKE_SLIDE, arguments={"request": "another worked example"}),
                           project, session)
    assert out["status"] == "dispatched"
    job = jobs.get(out["job_id"])
    assert job.kind == MAKE_SLIDE and job.payload == {"request": "another worked example", "after_slide": 4}

    out = executor.execute(ToolCallPart(id="c2", name=MAKE_SLIDE,
                                        arguments={"request": "show it", "after_slide": 7}), project, session)
    assert jobs.get(out["job_id"]).payload["after_slide"] == 7

    past_the_end = executor.execute(ToolCallPart(id="c3", name=MAKE_SLIDE,
                                                 arguments={"request": "show it", "after_slide": 12}), project, session)
    too_short = executor.execute(ToolCallPart(id="c4", name=MAKE_SLIDE, arguments={"request": "ab"}), project, session)
    assert past_the_end["status"] == "error" and too_short["status"] == "error"
    assert MAKE_SLIDE in {t.name for t in tool_definitions()}


class _Browser:
    """The job's channel to the browser: records what it was told to show."""

    def __init__(self) -> None:
        self.shown: list[ExtraSlide] = []

    async def show_extra_slide(self, extra: ExtraSlide) -> None:
        self.shown.append(extra)


@pytest.mark.anyio
async def test_make_slide_worker_makes_the_slide_and_tells_the_browser(settings):
    mock = MockProvider()
    svc = _services(settings, mock, renderer_factory=_scripted_factory())
    pid = await _saved_deck(svc, mock)
    _script_extra(mock)
    session = svc.state.start_session("local", pid)  # not attached: the test runs the job itself
    job = svc.jobs.dispatch(session, MAKE_SLIDE, {"request": "another put", "after_slide": 2}, announce=False)
    browser = _Browser()

    result = await make_slide(job, JobContext(session=session, services=svc, client=browser))

    assert result["summary"] == f'Extra slide "{EXTRA_PLAN["headline"]}" is ready after slide 3.'
    assert [e.extra_id for e in browser.shown] == [result["extra_id"]] and browser.shown[0].after_index == 2
    assert [e.extra_id for e in svc.state.get_project("local", pid).extra_slides] == [result["extra_id"]]


@pytest.mark.anyio
async def test_make_slide_worker_fails_with_the_renderer_message_when_no_browser(settings):
    mock = MockProvider()
    svc = _services(settings, mock)
    pid = await _saved_deck(svc, mock)
    no_browser = _services(settings.model_copy(update={"slide_browser": "/nonexistent/chrome"}), mock)
    session = no_browser.state.start_session("local", pid)
    job = no_browser.jobs.dispatch(session, MAKE_SLIDE, {"request": "another put", "after_slide": 2}, announce=False)
    with pytest.raises(RendererUnavailable, match="Chrome or Edge"):
        await make_slide(job, JobContext(session=session, services=no_browser))


def test_view_extra_and_extra_slide_messages_are_part_of_the_contract():
    view = p.CLIENT_MESSAGES.validate_json('{"type": "view_extra", "extra_id": null}')
    assert isinstance(view, p.ViewExtra) and view.extra_id is None
    ready = p.ExtraSlideReady(extra_id="extra_1", after_index=2, title="A put")
    assert ready.model_dump(mode="json") == {"type": "extra_slide", "extra_id": "extra_1", "after_index": 2,
                                             "title": "A put"}


# --- the voice session ----------------------------------------------------------


def _collector(sent: list):
    async def send(message):
        sent.append(message)
    return send


async def _voice_with_extra(settings, after: int = 0):
    mock = MockProvider()
    svc = _services(settings, mock, renderer_factory=_scripted_factory())
    svc.jobs.unregister("prepare_recap")  # recap and notes jobs would take the scripted replies meant for the tutor
    svc.jobs.unregister("scribe_notes")
    pid = await _saved_deck(svc, mock)
    _script_extra(mock)
    extra = await create_extra_slide(svc, "local", pid, after, "another put", ScriptedRenderer())
    sent: list = []
    voice = VoiceSession.start(svc, pid, _collector(sent))
    return voice, mock, svc, extra, sent


def _turn_images(mock: MockProvider) -> list[bytes]:
    """The images on the current turn's user message (the last request's last message)."""
    last = mock.requests[-1]
    return [part.data for part in last.messages[-1].parts if isinstance(part, ImagePart)]


@pytest.mark.anyio
async def test_open_extra_is_what_the_tutor_sees_on_the_next_turn(settings):
    voice, mock, svc, extra, _ = await _voice_with_extra(settings)
    deck_png = svc.slides.png(svc.slides.get("local", voice.session.project_id, 0))
    extra_png = svc.storage.load_bytes(extra.image_key)

    await voice.on_view_extra(extra.extra_id)
    assert voice.session.viewing_extra_id == extra.extra_id
    mock.script[:] = [reply("Here is the example.")]
    await voice.on_text("show me another example")
    await asyncio.wait_for(voice._task, timeout=5)
    assert _turn_images(mock) == [extra_png]
    assert f'On screen now: your extra slide "{extra.title}" (after slide 1).' in mock.requests[-1].system

    await voice.on_view_extra(None)
    mock.script[:] = [reply("Back to the deck.")]
    await voice.on_text("and the deck slide?")
    await asyncio.wait_for(voice._task, timeout=5)
    assert _turn_images(mock) == [deck_png]
    assert "On screen now" not in mock.requests[-1].system


@pytest.mark.anyio
async def test_extra_only_opens_on_its_own_slide_and_closes_when_the_student_moves(settings):
    voice, _, _, extra, sent = await _voice_with_extra(settings, after=0)

    await voice.on_view_extra("extra_missing")
    assert sent[-1].type == "error" and "no extra slide" in sent[-1].message

    await voice.on_slide(1)
    await voice.on_view_extra(extra.extra_id)
    assert sent[-1].type == "error" and "follows slide 1" in sent[-1].message
    assert voice.session.viewing_extra_id is None

    await voice.on_slide(0)
    await voice.on_view_extra(extra.extra_id)
    assert voice.session.viewing_extra_id == extra.extra_id
    await voice.on_slide(1)
    assert voice.session.viewing_extra_id is None


@pytest.mark.anyio
async def test_a_finished_extra_is_announced_to_the_browser(settings):
    voice, _, _, extra, sent = await _voice_with_extra(settings)
    await voice.show_extra_slide(extra)
    assert sent[-1] == p.ExtraSlideReady(extra_id=extra.extra_id, after_index=0, title=extra.title)


# --- REST ----------------------------------------------------------------------


EXTRA_KEYS = {"extra_id", "after_index", "request", "title", "role", "created_at"}


def _post(client, pid, after_index, request_text):
    return client.post(f"/api/projects/{pid}/extras", json={"after_index": after_index, "request": request_text})


def test_extras_endpoints_round_trip(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        mock.script[:] = _extra_script()
        r = _post(client, pid, 4, "show another worked example")
        assert r.status_code == 202, r.text
        gid = r.json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "done" and status["kind"] == "extra" and status["project_id"] == pid, status

        (extra,) = client.get(f"/api/projects/{pid}").json()["extra_slides"]
        assert set(extra) == EXTRA_KEYS and extra["after_index"] == 4 and extra["title"] == EXTRA_PLAN["headline"]
        eid = extra["extra_id"]
        png = client.get(f"/api/projects/{pid}/extras/{eid}.png")
        assert png.status_code == 200 and png.headers["content-type"] == "image/png" and png.content.startswith(PNG_MAGIC)
        page = client.get(f"/api/projects/{pid}/extras/{eid}.html")
        assert page.status_code == 200 and "Extra · after 5" in page.text

        assert client.delete(f"/api/projects/{pid}/extras/{eid}").status_code == 204
        assert client.get(f"/api/projects/{pid}").json()["extra_slides"] == []
        assert client.get(f"/api/projects/{pid}/extras/{eid}.png").status_code == 404
        assert not svc.storage.exists(extra_key("local", pid, eid, "png"))

        mock.script[:] = _extra_script()
        assert _post(client, pid, 1, "one more put").status_code == 202
        client.portal.call(svc.generations.wait_all)
        kept = svc.state.get_project("local", pid).extra_slides[0]
        assert client.delete(f"/api/projects/{pid}").status_code == 204
    assert not svc.storage.exists(kept.image_key) and not svc.storage.exists(kept.html_key)


def test_extras_checks_project_slide_and_request_before_making_anything(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
        assert _post(client, "nope", 0, "show it").status_code == 404
        assert _post(client, pid, DECK_SLIDES + 1, "show it").status_code == 404
        assert _post(client, pid, -1, "show it").status_code == 422
        assert _post(client, pid, 0, "ab").status_code == 422
        assert _post(client, pid, 0, "x" * 501).status_code == 422
        assert client.get(f"/api/projects/{pid}/extras/extra_x.png").status_code == 404
        assert client.delete(f"/api/projects/{pid}/extras/extra_x").status_code == 404
        assert client.delete("/api/projects/nope/extras/extra_x").status_code == 404


def test_extras_need_a_browser(settings):
    mock = MockProvider()
    svc, client = _client(settings, mock, _scripted_factory())
    with client:
        pid = _generate(client, svc, mock)
    no_browser = settings.model_copy(update={"slide_browser": "/nonexistent/chrome"})
    _, client = _client(no_browser, mock, None)
    with client:
        r = _post(client, pid, 1, "show it")
    assert r.status_code == 503 and "Chrome or Edge" in r.json()["detail"]


def test_public_extra_info_hides_teaching_notes_and_storage_keys():
    extra = ExtraSlide(extra_id="extra_1", after_index=2, title="A put", image_key="k.png", html_key="k.html",
                       text="t", teaching_notes="secret notes")
    info = ExtraSlideInfo.model_validate(extra.model_dump()).model_dump()
    assert set(info) == EXTRA_KEYS and "secret notes" not in json.dumps(info)


def test_make_slide_jobs_get_a_longer_timeout_than_the_default():
    from backend.jobs.registry import DEFAULT_JOB_TIMEOUT_S, JobRegistry
    from backend.workers import EXTRA_SLIDE_TIMEOUT_S, register_workers

    jobs = JobRegistry()
    register_workers(jobs)
    assert jobs._timeouts["make_slide"] == EXTRA_SLIDE_TIMEOUT_S > DEFAULT_JOB_TIMEOUT_S
    assert "draw_diagram" not in jobs._timeouts
