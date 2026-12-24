"""Dynamic cadence controller, voice catalog, and end-to-end TTS style/voice routing."""

from __future__ import annotations

import asyncio
import io

import pytest
from reportlab.pdfgen import canvas
from sqlmodel import Session

from backend.agents.teacher import SentenceEvent, TeacherAgent
from backend.jobs.registry import JobRegistry
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.speech.cadence import CADENCE_STYLES, CadenceParser, default_cadence, strip_cadence_tag
from backend.state import TutorMode
from backend.state.models import ProjectState, SessionState, SyllabusNode
from backend.services import Services
from backend.voice.session import VoiceSession
from tests.fakes import FakeSTT, FakeTTS

pytestmark = pytest.mark.anyio


def _pdf(pages):
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for t in pages:
        c.drawString(72, 700, t)
        c.showPage()
    c.save()
    return buf.getvalue()


def test_cadence_parser_streams_across_arbitrary_splits():
    parser = CadenceParser()
    chunks = ["[meas", "ured] ", "First look at KV cache. ", "Notice it is linear."]
    out = "".join(parser.feed(c) for c in chunks) + parser.flush()
    assert parser.cadence == "measured"
    assert out == "First look at KV cache. Notice it is linear."


def test_cadence_parser_passes_plain_and_non_cadence_brackets():
    plain = CadenceParser()
    assert "".join(plain.feed(c) for c in ["Hello", " world."]) + plain.flush() == "Hello world."
    assert plain.cadence is None

    brackets = CadenceParser()
    assert "".join(brackets.feed(c) for c in ["[note", "] Keep reading."]) + brackets.flush() == "[note] Keep reading."
    assert brackets.cadence is None


def test_default_cadence_and_strip_tag():
    assert default_cadence("EXPLAIN", "math") == "measured"
    assert default_cadence("EXPLAIN", "intuition") == "brisk"
    assert default_cadence("SOCRATIC_PROBE") == "probing"
    assert default_cadence("PROBE_NARROW") == "corrective"
    assert default_cadence("CONFIRM") == "confirming"
    assert strip_cadence_tag(" [corrective] Check the arrow.") == ("corrective", "Check the arrow.")


async def test_teacher_strips_cadence_tag_from_history_and_attaches_to_events(settings):
    mock = MockProvider().push(reply("[measured] Focus on the hazard rate. It drives the spread."))
    from backend.db import init_db, make_engine
    from backend.state import StateManager

    engine = make_engine(settings.database_url)
    init_db(engine)
    manager = StateManager(engine)
    project = manager.create_project("p1", syllabus=[SyllabusNode(chapter_id="ch_1", title="CDS", slide_range=(0, 2), depth="math")])
    session = manager.start_session("local", "p1")
    session.mode = TutorMode.EXPLAIN
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry(), state_manager=manager)

    events = [ev async for ev in agent.stream_turn(project, session, "explain this", None)]
    sentences = [e for e in events if isinstance(e, SentenceEvent)]
    assert [s.text for s in sentences] == ["Focus on the hazard rate.", "It drives the spread."]
    assert all(s.cadence == "measured" for s in sentences)
    assert "[measured]" not in session.recent_turns[-1].text


async def test_voice_session_routes_cadence_style_and_voice_switch(settings):
    mock, stt, tts = MockProvider(), FakeSTT(), FakeTTS()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=stt, tts=tts)
    svc.state.create_project("deck", title="CDS", total_slides=1)
    with Session(svc.engine) as db:
        ingest = __import__("backend.ingestion", fromlist=["ingest_pdf"]).ingest_pdf
        ingest("local", "deck", _pdf(["Credit Default Swaps"]), svc.storage, db)
        db.commit()

    sent = []

    async def send(msg):
        if msg.type != "stats":
            sent.append(msg)

    voice = VoiceSession.start(svc, "deck", send)
    voice.session.mode = TutorMode.EXPLAIN
    mock.push(reply("[emphatic] Default swaps transfer credit risk cleanly."))
    await voice.on_text("summarize")
    await asyncio.wait_for(voice._task, timeout=5)

    assert tts.spoken == ["Default swaps transfer credit risk cleanly."]
    assert tts.styles[-1] == CADENCE_STYLES["emphatic"]
    assert tts.voices[-1] is None  # default configured voice

    await voice.on_voice("Charon")
    mock.push(reply("Now let's check recovery rate."))
    await voice.on_text("continue")
    await asyncio.wait_for(voice._task, timeout=5)
    assert tts.voices[-1] == "Charon"
    assert tts.styles[-1] == CADENCE_STYLES["brisk"]

    await voice.on_voice("NotARealVoice")
    assert sent[-1].type == "error"
    await voice.close()


async def test_tag_is_stripped_when_the_tutor_draws_before_speaking(settings):
    """Seen live: a tool-only first step left the tag in the reply, shown and spoken as "[measured]"."""
    mock = MockProvider(script=[
        tool_call("annotate_slide", kind="circle", x=500, y=500),
        reply("[measured] Look at the circle. It is the mask."),
    ])
    agent = TeacherAgent(ModelRouter(settings, {"mock": mock}), JobRegistry())
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.EXPLAIN)
    result = await agent.run_turn(ProjectState(project_id="p"), session, "explain", None)
    assert result.reply_text == "Look at the circle. It is the mask."
    assert result.cadence == "measured"
