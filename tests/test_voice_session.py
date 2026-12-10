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
    # Recap jobs would take scripted replies meant for the teacher; test_recap_* run them on purpose.
    svc.jobs.unregister("prepare_recap")
    svc.state.create_project("deck", title="Inference", total_slides=2)
    with Session(svc.engine) as db:
        ingest_pdf("local", "deck", _pdf(["Prefill is parallel", "Decode is memory bound"]), svc.storage, db)
        db.commit()
    sent: list = []

    async def send(message):
        # Per-turn stats follow every turn_end; tests of the turn sequence ignore them
        # (test_stats_follow_each_turn covers them).
        if message.type != "stats":
            sent.append(message)
        else:
            svc.stats_sent.append(message)

    svc.stats_sent = []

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


async def test_stats_follow_each_turn_with_timings_and_calls(harness):
    voice, mock, _, _, sent, svc = harness
    mock.push(reply(LONG))
    await voice.on_text("why is decode slow?")
    await _wait_turn(voice)
    await asyncio.sleep(0)
    stats = svc.stats_sent[-1]
    assert stats.calls == 1 and stats.failed_calls == 0  # one teacher reply (speech fakes are not metered)
    assert stats.last_turn.first_sentence_ms is not None and stats.last_turn.first_audio_ms is not None
    assert stats.last_turn.model_calls == 1


async def test_failed_turn_offers_retry_and_leaves_history_clean(harness):
    voice, mock, _, _, sent, _ = harness
    voice.session.mode, voice.session.probe_attempts = TutorMode.SOCRATIC_PROBE, 1
    mock.push(tool_call(ASSESS, assessment="incorrect"))  # then the script runs out: the reply call fails
    await voice.on_text("it copies the data")
    await _wait_turn(voice)
    error = next(m for m in sent if m.type == "error")
    assert error.retry_text == "it copies the data"
    assert voice.session.recent_turns == []  # nothing spoken: the turn is forgotten
    assert (voice.session.mode, voice.session.probe_attempts) == (TutorMode.SOCRATIC_PROBE, 1)


async def test_diagram_round_trip_through_the_browser(harness):
    import json

    voice, mock, _, _, sent, svc = harness
    mock.push(
        tool_call("draw_diagram", intent="show decode reading weights", format="mermaid"),
        reply("I'm sketching that for you."),
        reply(json.dumps({"title": "Decode", "source": "flowchart LR\n W[Weights]-->T[Token]", "caption": "c"})),
        reply(json.dumps({"pass": True, "problems": [], "fix": ""})),
    )
    await voice.on_text("can you draw it?")
    await _wait_turn(voice)
    for _ in range(50):  # the job runs in the background
        render = next((m for m in sent if m.type == "diagram_render"), None)
        if render:
            break
        await asyncio.sleep(0.01)
    assert render is not None and render.source.startswith("flowchart LR")
    await voice.on_diagram_rendered(render.job_id, render.attempt, b"\x89PNG", None)
    for _ in range(50):
        if any(m.type == "diagram" for m in sent):
            break
        await asyncio.sleep(0.01)
    ready = next(m for m in sent if m.type == "diagram")
    assert ready.title == "Decode" and ready.slide_index == 0
    await asyncio.sleep(0.02)
    statuses = [m.status for m in sent if m.type == "job" and m.kind == "draw_diagram"]
    assert statuses == ["dispatched", "completed"]
    assert any("is now on the whiteboard" in e for e in voice.session.pending_events)


async def test_close_writes_notes_and_a_new_summary(harness):
    import json

    voice, mock, _, _, _, svc = harness
    mock.push(reply("Decode is memory bound."))
    await voice.on_text("why is decode slow?")
    await _wait_turn(voice)
    mock.push(
        reply(json.dumps({"bullets": ["Decode is limited by memory reads, not maths."]})),
        reply(json.dumps({"summary": "Discussed why decode is memory bound (slide 1)."})),
    )
    await voice.close()
    project = svc.state.get_project("local", "deck")
    assert project.rolling_summary == "Discussed why decode is memory bound (slide 1)."
    assert "Decode is limited by memory reads" in project.notes_markdown


async def test_log_records_mid_gen_interruption_and_drops_failed_turn(harness):
    voice, mock, _, _, sent, _ = harness
    mock.chunk_delay = 0.02
    mock.push(reply(LONG))
    await voice.on_text("go on")
    while not any(m.type == "audio" for m in sent):
        await asyncio.sleep(0.01)
    turn_id = sent[0].turn_id
    await voice.on_interrupt(turn_id, spoken_ms=3 * 300)
    assert [(l.speaker, l.text) for l in voice._log] == [
        ("Student", "go on"),
        ("Tutor", "Decode reads every [interrupted]"),
    ]

    # Pre-speech failure (script exhausted) leaves _log untouched.
    await voice.on_text("will fail")
    await _wait_turn(voice)
    assert len(voice._log) == 2


async def test_retryable_tts_failure_recovers_on_next_turn(harness):
    from backend.speech.base import SpeechError

    voice, mock, _, tts, sent, _ = harness
    orig = tts.synthesize
    calls = 0

    async def flaky(text, *, style=None):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise SpeechError("429 busy", retryable=True)
        async for chunk in orig(text, style=style):
            yield chunk

    tts.synthesize = flaky
    mock.push(reply("First reply."), reply("Second reply."))
    await voice.on_text("turn 1")
    await _wait_turn(voice)
    err = next(m for m in sent if m.type == "error")
    assert err.turn_id is None  # non-fatal TTS notice keeps barge-in state intact

    await voice.on_text("turn 2")
    await _wait_turn(voice)
    assert tts.spoken == ["Second reply."]


async def test_on_slide_refreshes_syllabus_and_close_respects_newer_session(harness):
    import json as _json
    from backend.curriculum.service import CurriculumService
    from tests.test_curriculum import SYLLABUS

    voice, mock, _, _, _, svc = harness
    mock.push(reply(_json.dumps({"chapters": SYLLABUS["chapters"][:1] + [dict(SYLLABUS["chapters"][1], first_slide=2)]})))
    await CurriculumService(svc).build_syllabus("deck")

    await voice.on_slide(1)
    assert voice.session.active_chapter_id == "ch_2"
    assert svc.state.get_project("local", "deck").last_slide_index == 1

    # Simulate another session opening before this closing session finishes _final_scribe.
    newer = svc.state.start_session("local", "deck")
    assert newer.current_slide_index == 1
    svc.state.update_project("local", "deck", lambda p: setattr(p, "last_slide_index", 0))
    await voice.close()
    assert svc.state.get_project("local", "deck").last_slide_index == 0


async def test_start_lecture_and_slide_auto_narration(harness):
    import json as _json
    from backend.curriculum.service import CurriculumService
    from tests.test_curriculum import SYLLABUS

    voice, mock, _, tts, sent, svc = harness
    mock.push(reply(_json.dumps({"chapters": SYLLABUS["chapters"][:1] + [dict(SYLLABUS["chapters"][1], first_slide=2)]})))
    await CurriculumService(svc).build_syllabus("deck")

    mock.push(reply("Here I cover LLM inference. Let's examine prefill first."))
    await voice.on_start_lecture()
    await _wait_turn(voice)

    req1 = mock.requests[-1]
    assert voice.session.mode == TutorMode.EXPLAIN
    assert "Syllabus:" in req1.system and "Full deck overview:" in req1.system
    assert "1: Prefill is parallel" in req1.system and "2: Decode is memory bound" in req1.system
    assert "transcript" not in _types(sent)
    assert len(tts.spoken) == 2

    mock.push(reply("Moving to slide two, my decode step is memory bound."))
    await voice.on_slide(1, narrate=True)
    await _wait_turn(voice)

    req2 = mock.requests[-1]
    assert voice.session.current_slide_index == 1
    assert "Slides covered this session: 1." in req2.system
    assert "Moved to slide 2" in req2.messages[-1].text
    assert "Decode is memory bound" in req2.system

