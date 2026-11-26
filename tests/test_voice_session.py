"""VoiceSession end to end, with a scripted model and fake speech (no network)."""

import asyncio
import io

import pytest
from reportlab.pdfgen import canvas
from sqlmodel import Session

from backend.agents.tools import ASSESS
from backend.ingestion import ingest_pdf
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart
from backend.services import Services
from backend.state import INTERRUPTED_MARKER, TutorMode
from backend.voice import protocol as p
from backend.voice.session import VoiceSession
from tests.fakes import FakeSTT, FakeTTS

pytestmark = pytest.mark.anyio

LONG = (
    "Decode reads every weight from memory for each new token. "
    "That memory traffic, not the math, sets the speed. "
    "Batching lets one read serve many sequences at once."
)


def _pdf(pages):
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for t in pages:
        c.drawString(72, 700, t)
        c.showPage()
    c.save()
    return buf.getvalue()


@pytest.fixture
def harness(settings):
    mock, stt, tts = MockProvider(), FakeSTT(), FakeTTS()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=stt, tts=tts)
    svc.state.create_project("deck", title="Inference", total_slides=2)
    with Session(svc.engine) as db:
        ingest_pdf("local", "deck", _pdf(["Prefill is parallel", "Decode is memory bound"]), svc.storage, db)
        db.commit()
    sent: list = []

    async def send(message):
        sent.append(message)

    voice = VoiceSession.start(svc, "deck", send)
    voice.session.mode = TutorMode.EXPLAIN
    return voice, mock, stt, tts, sent, svc


async def _wait_turn(voice):
    await asyncio.wait_for(voice._task, timeout=5)


def _types(sent):
    return [m.type for m in sent]


async def test_text_turn_streams_sentences_and_audio_in_order(harness):
    voice, mock, _, tts, sent, _ = harness
    mock.push(reply(LONG))
    await voice.on_text("why is decode slow?")
    await _wait_turn(voice)
    kinds = _types(sent)
    assert kinds[0] == "transcript" and kinds[-1] == "turn_end"
    assert kinds.count("sentence") == 3 and kinds.count("audio") == 6
    # each sentence's text is announced before its audio
    for seq in range(3):
        first_audio = next(i for i, m in enumerate(sent) if m.type == "audio" and m.seq == seq)
        sentence_at = next(i for i, m in enumerate(sent) if m.type == "sentence" and m.seq == seq)
        assert sentence_at < first_audio
    assert tts.spoken == [m.text for m in sent if m.type == "sentence"]
    # the current slide's PNG and text reached the model
    req = mock.requests[0]
    assert any(isinstance(part, ImagePart) and part.data for part in req.messages[-1].parts)
    assert "Prefill is parallel" in req.system


async def test_utterance_goes_through_stt(harness):
    voice, mock, stt, _, sent, _ = harness
    mock.push(reply("Because each step rereads all weights."))
    await voice.on_utterance(b"RIFFwav", "audio/wav")
    await _wait_turn(voice)
    assert stt.calls == [(b"RIFFwav", "audio/wav")]
    assert sent[0] == p.TranscriptMessage(turn_id=sent[0].turn_id, text="why is decode slow?")


async def test_empty_transcript_skips_turn(harness):
    voice, mock, stt, _, sent, _ = harness
    stt.text = ""
    await voice.on_utterance(b"x", "audio/wav")
    await _wait_turn(voice)
    assert _types(sent) == ["transcript"] and not mock.requests


async def test_interrupt_cancels_and_truncates_to_heard_text(harness):
    voice, mock, _, tts, sent, svc = harness
    mock.chunk_delay = 0.02
    mock.push(reply(LONG))
    await voice.on_text("go on")
    while not any(m.type == "audio" for m in sent):
        await asyncio.sleep(0.01)
    turn_id = sent[0].turn_id
    await voice.on_interrupt(turn_id, spoken_ms=3 * 300)  # three words' worth of audio
    interrupted = next(m for m in sent if m.type == "interrupted")
    assert interrupted.heard_text == "Decode reads every"
    assert voice._task.done() and "turn_end" not in _types(sent)
    stored = [m for m in voice.session.recent_turns if m.turn_id == turn_id and m.role == "assistant"]
    assert stored[-1].text == f"Decode reads every {INTERRUPTED_MARKER}"


async def test_stale_interrupt_is_ignored(harness):
    voice, mock, _, _, sent, _ = harness
    mock.push(reply("Short answer here, nothing more."))
    await voice.on_text("hi")
    await _wait_turn(voice)
    await voice.on_interrupt("turn_old", 100)
    assert "interrupted" not in _types(sent)


async def test_new_input_while_turn_runs_cancels_it(harness):
    voice, mock, _, _, sent, _ = harness
    mock.chunk_delay = 0.02
    mock.push(reply(LONG), reply("Sure, next topic then."))
    await voice.on_text("first")
    await asyncio.sleep(0.05)
    await voice.on_text("second")
    await _wait_turn(voice)
    assert _types(sent).count("interrupted") == 1 and _types(sent)[-1] == "turn_end"


async def test_tts_failure_degrades_to_text(harness):
    voice, mock, _, tts, sent, _ = harness
    tts.fail = True
    mock.push(reply(LONG))
    await voice.on_text("go")
    await _wait_turn(voice)
    kinds = _types(sent)
    assert kinds.count("sentence") == 3 and "audio" not in kinds and kinds.count("error") == 1
    assert kinds[-1] == "turn_end"


async def test_stt_failure_reports_error(harness):
    voice, mock, stt, _, sent, _ = harness
    stt.fail = True
    await voice.on_utterance(b"x", "audio/wav")
    await _wait_turn(voice)
    assert sent[-1].type == "error" and "GEMINI_API_KEY" in sent[-1].message


async def test_probe_breaker_runs_through_the_voice_pipeline(harness):
    voice, mock, _, _, sent, _ = harness
    voice.session.mode, voice.session.probe_attempts = TutorMode.SOCRATIC_PROBE, 1
    mock.push(tool_call(ASSESS, assessment="no_idea"), reply("Here is the answer, directly and plainly."))
    await voice.on_text("no idea")
    await _wait_turn(voice)
    end = sent[-1]
    assert end.type == "turn_end" and end.mode == TutorMode.EXPLAIN and end.probe_attempts == 0
    assert "record_turn_assessment" in end.tool_calls


async def test_slide_whiteboard_mode_and_close(harness):
    voice, mock, _, _, sent, svc = harness
    await voice.on_slide(1)
    await voice.on_mode(TutorMode.WHITEBOARD_CRITIQUE)
    await voice.on_whiteboard(b"\x89PNG-board", "A -> B")
    mock.push(reply("Your arrow points the wrong way."))
    await voice.on_text("is this right?")
    await _wait_turn(voice)
    current = mock.requests[0].messages[-1]
    assert [part.label for part in current.parts if isinstance(part, ImagePart)] == ["slide 2", "student whiteboard"]
    assert "Decode is memory bound" in mock.requests[0].system and "A -> B" in mock.requests[0].system
    states = [m for m in sent if m.type == "state"]
    assert states[0].slide_index == 1 and states[1].mode == TutorMode.WHITEBOARD_CRITIQUE
    await voice.on_slide(9)
    assert sent[-1].type == "error"
    await voice.close()
    assert svc.state.get_project("local", "deck").last_slide_index == 1


async def test_debrief_runs_a_turn_with_the_mistakes(harness):
    import json as _json

    from backend.curriculum.service import CurriculumService, ItemSubmission, Submission
    from tests.test_curriculum import CHECKPOINT, SYLLABUS, by_prompt

    voice, mock, _, _, sent, svc = harness
    cur = CurriculumService(svc)
    mock.push(reply(_json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    mock.push(reply(_json.dumps(CHECKPOINT)))
    a = await cur.create_checkpoint("deck", "ch_1")
    fb = a.items[0]
    await cur.submit("deck", a.assignment_id, Submission(answers={fb.id: ItemSubmission(blanks={fb.blanks[0].id: "quadratically"})}))

    await voice.on_debrief("missing")
    assert sent[-1].type == "error"
    mock.push(reply("Let's start with the blank you missed."))
    await voice.on_debrief(a.assignment_id)
    await _wait_turn(voice)
    req = mock.requests[-1]
    assert "[DIRECTIVE: ASSIGNMENT_DEBRIEF]" in req.system and "blank 1: quadratically" in req.system
    assert "scored" in req.messages[-1].text
    kinds = _types(sent)
    assert "transcript" not in kinds[kinds.index("state"):]  # app-started turn isn't echoed as the student
    assert voice.session.mode == TutorMode.ASSIGNMENT_DEBRIEF
    await voice.on_mode(TutorMode.EXPLAIN)
    assert voice.session.debrief_assignment_id is None


async def test_stt_is_biased_toward_current_chapter_terms(harness):
    import json as _json

    from backend.curriculum.service import CurriculumService
    from tests.test_curriculum import SYLLABUS

    voice, mock, stt, _, _, svc = harness
    mock.push(reply(_json.dumps({"chapters": SYLLABUS["chapters"][:1] + [dict(SYLLABUS["chapters"][1], first_slide=2)]})))
    await CurriculumService(svc).build_syllabus("deck")
    voice._refresh_project()
    seen = {}

    async def transcribe(audio, mime_type, *, custom_vocabulary=None, language_codes=None):
        seen["vocab"] = custom_vocabulary
        from backend.speech.base import Transcript
        return Transcript("")

    stt.transcribe = transcribe
    await voice.on_utterance(b"x", "audio/wav")
    await _wait_turn(voice)
    assert seen["vocab"] == ["KV cache"]
