"""Phase 3 workers: job runner, Visual Worker, Scribe, fact-check, fast assessor."""

import asyncio
import json

import pytest

from backend.agents.directives import directive_text, tag as directive_tag
from backend.agents.tools import ASSESS
from backend.jobs import JobContext, JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.llm.schemas import ModelResponse, Source
from backend.services import Services
from backend.state.models import SessionState, SyllabusNode, TutorMode
from backend.workers.factcheck import fact_check_slide, parse_verdict
from backend.workers.scribe import merge_notes, section_bullets, summarize_session, write_notes
from backend.workers.visual import DiagramError, clean_mermaid, clean_svg, draw_diagram

pytestmark = pytest.mark.anyio

SVG = '<svg viewBox="0 0 800 500" width="800" height="500"><rect width="800" height="500" fill="white"/><text x="10" y="40">A</text></svg>'


def _json(**fields) -> ModelResponse:
    return reply(json.dumps(fields))


@pytest.fixture
def svc(settings):
    mock = MockProvider()
    services = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}))
    services.state.create_project(
        "deck", title="OS", total_slides=10,
        syllabus=[SyllabusNode(chapter_id="ch_1", title="Locks", slide_range=(0, 9))],
    )
    services.mock = mock
    return services


def _session(svc) -> SessionState:
    return svc.state.start_session("local", "deck")


class FakeBrowser:
    """Stands in for the voice session's browser channel."""

    def __init__(self, renders):
        self.renders, self.requests, self.shown = list(renders), [], []

    async def request_render(self, job_id, attempt, fmt, source):
        from backend.voice.session import RenderResult

        self.requests.append((attempt, fmt, source))
        return self.renders.pop(0)

    async def show_diagram(self, job_id, attempt, diagram):
        self.shown.append(diagram)


# job runner


async def test_runner_runs_handler_notifies_and_announces():
    jobs, seen = JobRegistry(), []

    async def handler(job, ctx):
        return {"summary": "done"}

    async def listener(job):
        seen.append(job.status)

    session = SessionState(session_id="s", project_id="p")
    jobs.register("work", handler)
    jobs.attach(JobContext(session=session, services=None), listener)
    job = jobs.dispatch(session, "work", {})
    await asyncio.sleep(0.05)
    assert job.status == "completed" and seen == ["dispatched", "completed"]
    assert session.pending_events[-1] == f"[Job {job.job_id} completed: work - done]"


async def test_runner_quiet_jobs_and_detach_cancels():
    jobs = JobRegistry()
    started = asyncio.Event()

    async def slow(job, ctx):
        started.set()
        await asyncio.sleep(10)
        return {}

    session = SessionState(session_id="s", project_id="p")
    jobs.register("slow", slow)
    jobs.attach(JobContext(session=session, services=None))
    job = jobs.dispatch(session, "slow", {}, announce=False)
    await asyncio.wait_for(started.wait(), 1)
    await jobs.detach("s")
    assert job.status == "cancelled" and session.pending_events == []
    assert jobs.jobs("s") == []


async def test_notify_snapshots_job_status():
    jobs, seen = JobRegistry(), []

    async def fast(job, ctx):
        return {"summary": "ok"}

    async def listener(job):
        await asyncio.sleep(0.01)
        seen.append(job.status)

    session = SessionState(session_id="s", project_id="p")
    jobs.register("fast", fast)
    jobs.attach(JobContext(session=session, services=None), listener)
    jobs.dispatch(session, "fast", {})
    await asyncio.sleep(0.05)
    assert seen == ["dispatched", "completed"]


async def test_without_attachment_jobs_stay_dispatched():
    jobs = JobRegistry()
    jobs.register("work", lambda job, ctx: None)
    session = SessionState(session_id="s", project_id="p")
    assert jobs.dispatch(session, "work", {}).status == "dispatched"


# visual worker


def test_svg_cleaning_removes_active_content_and_requires_viewbox():
    dirty = ('```svg\n<SVG viewBox="0 0 10 10" onload=x()><script>alert(1)</script><rect onclick="x()" width="5"/>'
             '<iframe src="https://evil.test"/><a href="javascript:evil()">x</a><a href="data:text/html,1">y</a>'
             '<foreignObject><div/></foreignObject></SVG>\n```')
    clean = clean_svg(dirty)
    assert "<script" not in clean and "onclick" not in clean and "onload" not in clean
    assert "javascript:" not in clean and "data:" not in clean and "<iframe" not in clean
    assert "foreignObject" not in clean and 'xmlns="http://www.w3.org/2000/svg"' in clean
    slash_handler = clean_svg('<svg/onload="alert(1)" viewBox="0 0 100 100"><rect width="10" height="10"/></svg>')
    assert "onload" not in slash_handler.lower()
    with pytest.raises(DiagramError):
        clean_svg("<svg><rect/></svg>")


def test_mermaid_cleaning_allows_supported_types_only():
    assert clean_mermaid("```mermaid\nflowchart LR\n  A-->B\n```") == "flowchart LR\n  A-->B"
    assert clean_mermaid("%%{init: {}}%%\nsequenceDiagram\n A->>B: hi").startswith("sequenceDiagram")
    with pytest.raises(DiagramError):
        clean_mermaid("pie title Pets\n \"Dogs\": 3")


async def test_diagram_retries_once_after_failed_check_then_pins(svc):
    from backend.voice.session import RenderResult

    session = _session(svc)
    svc.mock.push(
        _json(title="Lock", source="flowchart LR\n A-->B", caption="c"),
        _json(**{"pass": False, "problems": ["labels overlap"], "fix": "spread nodes"}),
        _json(title="Lock", source="flowchart TD\n A-->B", caption="Only one holder."),
        _json(**{"pass": True, "problems": [], "fix": ""}),
    )
    browser = FakeBrowser([RenderResult(png=b"png1"), RenderResult(png=b"png2")])
    job = svc.jobs.dispatch(session, "draw_diagram", {"intent": "show the lock", "format": "mermaid", "slide_index": 2})
    result = await draw_diagram(job, JobContext(session=session, services=svc, client=browser))
    assert result["attempts"] == 2 and browser.shown[0].source == "flowchart TD\n A-->B"
    retry_prompt = svc.mock.requests[2].messages[0].text
    assert "labels overlap" in retry_prompt and "spread nodes" in retry_prompt
    assert [r.model for r in svc.mock.requests] == ["mock-teacher", "mock-vision", "mock-teacher", "mock-vision"]
    saved = svc.state.get_project("local", "deck").diagrams
    assert len(saved) == 1 and saved[0].slide_index == 2


async def test_diagram_is_dropped_after_two_failures_including_render_errors(svc):
    from backend.voice.session import RenderResult

    session = _session(svc)
    svc.mock.push(
        _json(title="T", source="flowchart LR\n A-->", caption=""),
        _json(title="T", source="flowchart LR\n A-->B", caption=""),
        _json(**{"pass": False, "problems": ["clipped label"], "fix": "smaller text"}),
    )
    browser = FakeBrowser([RenderResult(error="Parse error on line 2"), RenderResult(png=b"png")])
    job = svc.jobs.dispatch(session, "draw_diagram", {"intent": "x", "format": "mermaid"})
    with pytest.raises(DiagramError, match="clipped label"):
        await draw_diagram(job, JobContext(session=session, services=svc, client=browser))
    assert "Parse error" in svc.mock.requests[1].messages[0].text  # render error fed back
    assert svc.state.get_project("local", "deck").diagrams == []


# scribe


def test_notes_merge_appends_under_chapter_without_duplicates():
    md = merge_notes("", "Locks", ["A mutex is a lock.", "Only one holder."])
    md = merge_notes(md, "Deadlock", ["Opposite lock order deadlocks."])
    md = merge_notes(md, "Locks", ["a mutex is a lock", "Waiters block."])
    assert section_bullets(md, "Locks") == ["A mutex is a lock.", "Only one holder.", "Waiters block."]
    assert md.index("## Locks") < md.index("## Deadlock")


async def test_write_notes_job_merges_bullets(svc):
    session = _session(svc)
    svc.mock.push(_json(bullets=["A mutex is a single key to a room.", "Watch out: it doesn't copy data."]))
    job = svc.jobs.dispatch(session, "scribe_notes", {"chapter_id": "ch_1", "transcript": "Student: hi\nTutor: x"},
                            announce=False)
    result = await write_notes(job, JobContext(session=session, services=svc))
    notes = svc.state.get_project("local", "deck").notes_markdown
    assert result["added"] == 2 and notes.startswith("## Locks\n- A mutex is a single key")


async def test_summary_needs_a_student_turn(svc):
    project = svc.state.get_project("local", "deck")
    assert await summarize_session(svc, project, [("Tutor", "hello")]) is None
    svc.mock.push(_json(summary="Covered mutexes on slides 1-3; resume at slide 4."))
    summary = await summarize_session(svc, project, [("Student", "what is a mutex"), ("Tutor", "a lock")])
    assert summary.startswith("Covered mutexes")


# fact-check


def test_verdict_parsing_is_forgiving():
    assert parse_verdict("VERDICT: **outdated**\nNOTE: Now 288 GB.") == ("outdated", "Now 288 GB.")
    assert parse_verdict("VERDICT: maybe\nNOTE: x")[0] == "unclear"
    assert parse_verdict("no format at all")[0] == "unclear"


async def test_fact_check_is_grounded_and_stores_sources(svc):
    session = _session(svc)
    svc.mock.push(ModelResponse(message=reply("VERDICT: outdated\nNOTE: It is 288 GB now.").message,
                                sources=[Source(title="nvidia.com", url="https://example.com/a")],
                                search_queries=["gpu memory"]))
    job = svc.jobs.dispatch(session, "fact_check_slide", {"slide_index": 3, "claim": "Max GPU memory is 80 GB"})
    result = await fact_check_slide(job, JobContext(session=session, services=svc))
    assert svc.mock.requests[0].grounded and result["verdict"] == "outdated"
    citation = svc.state.get_project("local", "deck").citations[0]
    assert citation.slide_index == 3 and citation.sources[0].title == "nvidia.com"


# fast assessor


def test_directive_drops_log_instruction_once_logged():
    assert "log_misconception" in directive_text("PROBE_NARROW")
    trimmed = directive_text("PROBE_NARROW", misconception_logged=True)
    assert "log_misconception" not in trimmed and trimmed.startswith(directive_tag("PROBE_NARROW"))


async def test_assessment_runs_on_assessor_role_and_logs_misconception(settings):
    from backend.agents.teacher import TeacherAgent
    from backend.state import StateManager
    from backend.db import init_db, make_engine

    settings = settings.model_copy(update={"assessor_fast_model": "mock-assessor"})
    engine = make_engine(settings.database_url)
    init_db(engine)
    manager = StateManager(engine)
    project = manager.create_project("p1", title="OS", syllabus=[SyllabusNode(chapter_id="ch_1", title="Locks", slide_range=(0, 5))])
    session = manager.start_session("local", "p1")
    session.mode, session.active_chapter_id = TutorMode.SOCRATIC_PROBE, "ch_1"
    mock = MockProvider().push(
        tool_call(ASSESS, assessment="incorrect", reason="r", misconception="Thinks a mutex copies the data."),
        reply("Not quite. What happens to the second thread?"),
    )
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry(), state_manager=manager)
    result = await agent.run_turn(project, session, "it copies the data", None)
    assert [r.model for r in mock.requests] == ["mock-assessor", "mock-teacher"]
    assert result.misconception_logged and "log_misconception" not in mock.requests[1].system
    assert manager.get_project("local", "p1").misconceptions[0].description == "Thinks a mutex copies the data."


def test_assessor_falls_back_to_teacher_settings(settings):
    assert settings.model_for("assessor_fast") == "mock-teacher"
    s2 = settings.model_copy(update={"assessor_fast_model": "fast", "assessor_fast_thinking_level": "minimal"})
    assert (s2.model_for("assessor_fast"), s2.thinking_for("assessor_fast")) == ("fast", "minimal")
    s3 = settings.model_copy(update={"teacher_fast_thinking_level": "low", "assessor_fast_thinking_level": "minimal"})
    assert s3.thinking_for("assessor_fast") == "low"  # no model of its own: the teacher's settings apply
