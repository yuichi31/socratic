"""Preflight against the real Gemini API: one cheap call per model path.

Run before a session or after changing any model ID:

    uv run python scripts/live_check.py
    uv run python scripts/live_check.py --model qa_vision=gemini-4-hydrogen   # try an override
    uv run python scripts/live_check.py --expensive                           # the models in .env

By default the cheap profile runs (the free-tier key when one is set); --expensive checks the
models in .env. The first printed line says which profile was checked.

Checks every role in .env (with its thinking level), the teacher's two-step
probe turn (forced tool call, tool result, streamed reply) so thought
signatures round-trip, image input, structured JSON, and a TTS -> STT
round trip. Costs well under US$0.01. Never prints the API key.
"""

from __future__ import annotations

import argparse
import asyncio
import io
import sys
import time
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from PIL import Image, ImageDraw  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from backend.config import ROLES, Settings  # noqa: E402
from backend.model_profile import add_profile_flags, apply_profile, describe_models, profile_from_args  # noqa: E402
from backend.llm.router import ModelRouter  # noqa: E402
from backend.llm.schemas import (  # noqa: E402
    CanonicalMessage,
    ForcedTool,
    ImagePart,
    TextPart,
    ToolDefinition,
    ToolResultPart,
)
from backend.llm.structured import generate_json  # noqa: E402
from backend.speech.audio import make_wav  # noqa: E402
from backend.speech.factory import build_stt, build_tts  # noqa: E402

RESULTS: list[tuple[str, bool, str]] = []


def usage_note(usage: dict | None) -> str:
    if not usage:
        return "no usage"
    keys = (("prompt_token_count", "in"), ("candidates_token_count", "out"), ("thoughts_token_count", "think"))
    return " ".join(f"{label}={usage[k]}" for k, label in keys if k in usage)


async def check(name: str, coro) -> None:
    start = time.perf_counter()
    try:
        note = await coro
        RESULTS.append((name, True, f"{time.perf_counter() - start:5.1f}s  {note}"))
    except Exception as exc:  # report every failure, keep going
        detail = f"{type(exc).__name__}: {exc}".replace("\n", " ")[:400]
        RESULTS.append((name, False, f"{time.perf_counter() - start:5.1f}s  {detail}"))
        if "-v" in sys.argv:
            traceback.print_exc()


class Verdict(BaseModel):
    verdict: str
    reason: str


VERDICT_SCHEMA = {
    "type": "object",
    "properties": {"verdict": {"type": "string"}, "reason": {"type": "string"}},
    "required": ["verdict", "reason"],
}

ASSESS = ToolDefinition(
    name="record_turn_assessment",
    description="Classify the student's latest answer.",
    parameters={
        "type": "object",
        "properties": {
            "assessment": {"type": "string", "enum": ["correct", "partial", "incorrect", "no_idea"]},
            "reason": {"type": "string"},
        },
        "required": ["assessment", "reason"],
    },
)


async def plain(router: ModelRouter, role: str) -> str:
    r = await router.generate(role, [CanonicalMessage(role="user", parts=[TextPart(text="Reply with one word: ready")])])
    assert r.text.strip(), "empty reply"
    return f"{r.text.strip()[:20]!r}  {usage_note(r.usage)}"


async def probe_turn(router: ModelRouter) -> str:
    """Forced tool call -> tool result -> streamed reply: the SOCRATIC_PROBE shape."""
    history = [
        CanonicalMessage(role="user", parts=[TextPart(text="A mutex lets two threads hold the lock at once, right?")])
    ]
    system = "You are a Socratic tutor. Ask one short question; never lecture."
    step1 = await router.generate(
        "teacher_fast", history, system=system, tools=[ASSESS], tool_choice=ForcedTool(name="record_turn_assessment")
    )
    calls = step1.tool_calls
    assert calls and calls[0].name == "record_turn_assessment", f"no forced call: {step1.message}"
    signed = any(p.provider_metadata for p in step1.message.parts)
    history.append(step1.message)
    history.append(
        CanonicalMessage(role="tool", parts=[ToolResultPart(call_id=calls[0].id, name=calls[0].name, result={"ok": True})])
    )
    first_token = None
    start = time.perf_counter()
    text = ""
    async for event in router.stream("teacher_fast", history, system=system, tools=[ASSESS], tool_choice="none"):
        if hasattr(event, "text") and not hasattr(event, "message"):
            first_token = first_token or time.perf_counter() - start
            text += event.text
    assert text.strip(), "empty streamed reply"
    return (
        f"assessment={calls[0].arguments.get('assessment')} signature={'yes' if signed else 'no'} "
        f"first_token={first_token or 0:.1f}s reply={text.strip()[:60]!r}"
    )


async def teacher_probe_turn(router: ModelRouter) -> str:
    """A real SOCRATIC_PROBE turn through TeacherAgent: assessor step, then the streamed reply."""
    from backend.agents.teacher import SentenceEvent, TeacherAgent, TurnDone
    from backend.jobs import JobRegistry
    from backend.state.models import ProjectState, SessionState, TutorMode

    project = ProjectState(project_id="live-check", title="Operating Systems")
    session = SessionState(session_id="live", project_id="live-check", mode=TutorMode.SOCRATIC_PROBE)
    session.recent_turns = [
        CanonicalMessage(role="user", parts=[TextPart(text="Explain this slide.")], turn_id="t0"),
        CanonicalMessage(role="assistant", parts=[TextPart(
            text="A mutex is a lock. Why does it stop two threads entering the critical section together?")], turn_id="t0"),
    ]
    agent = TeacherAgent(router, JobRegistry())
    start, first, result = time.perf_counter(), None, None
    async for event in agent.stream_turn(project, session, "It gives each thread its own copy of the data.", None):
        if isinstance(event, SentenceEvent) and first is None:
            first = time.perf_counter() - start
        if isinstance(event, TurnDone):
            result = event.result
    assert result and result.reply_text, "no reply"
    return (f"assessment={result.assessment} misconception_logged={result.misconception_logged} "
            f"first_sentence={first or 0:.1f}s calls={result.model_calls} reply={result.reply_text[:50]!r}")


def test_png() -> bytes:
    img = Image.new("RGB", (480, 200), "white")
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 60, 160, 140], outline="black", width=3)
    draw.rectangle([300, 60, 440, 140], outline="black", width=3)
    draw.line([160, 100, 300, 100], fill="black", width=3)
    draw.text((50, 90), "Client", fill="black")
    draw.text((335, 90), "Server", fill="black")
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


async def vision(router: ModelRouter) -> str:
    v = await generate_json(
        router,
        "qa_vision",
        [TextPart(text="Is this a diagram of a client connected to a server? verdict: yes or no."), ImagePart(data=test_png())],
        VERDICT_SCHEMA,
        Verdict,
    )
    return f"verdict={v.verdict!r}"


async def structured(router: ModelRouter, role: str) -> str:
    v = await generate_json(
        router,
        role,
        [TextPart(text="Grade: 'A mutex allows only one thread in the critical section.' verdict: correct or incorrect.")],
        VERDICT_SCHEMA,
        Verdict,
    )
    return f"verdict={v.verdict!r}"


async def speech_round_trip(settings: Settings) -> str:
    sentence = "The mutex guards the critical section."
    tts, stt = build_tts(settings), build_stt(settings)
    pcm, rate, start, first = b"", 24000, time.perf_counter(), None
    async for chunk in tts.synthesize(sentence, style=settings.tts_style):
        first = first or time.perf_counter() - start
        pcm += chunk.pcm
        rate = chunk.sample_rate
    assert pcm, "TTS returned no audio"
    seconds = len(pcm) / 2 / rate
    transcript = await stt.transcribe(make_wav(pcm, rate), "audio/wav", custom_vocabulary=["mutex"])
    heard = transcript.text.strip()
    assert "mutex" in heard.lower(), f"STT heard {heard!r}"
    return f"tts first_audio={first:.1f}s audio={seconds:.1f}s  stt={heard!r}"


def build_settings(overrides: dict[str, str]) -> Settings:
    """Settings for the profile already set in MODEL_PROFILE. An override is set after the profile
    is applied, so it still wins in the cheap profile."""
    settings = Settings()
    for role, model in overrides.items():
        if role not in ROLES:
            raise SystemExit(f"live_check: unknown role {role!r} (roles: {', '.join(ROLES)})")
        setattr(settings, f"{role}_model", model)
    return settings


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", action="append", default=[], help="override, e.g. qa_vision=gemini-4-hydrogen")
    parser.add_argument("-v", action="store_true", help="print tracebacks")
    add_profile_flags(parser)
    args = parser.parse_args()
    apply_profile(profile_from_args(args))  # before Settings() reads the environment
    overrides = dict(item.split("=", 1) for item in args.model)
    settings = build_settings(overrides)

    print(describe_models(settings))
    for role in ROLES:
        print(f"  {role:13} {settings.model_for(role)}  thinking={settings.thinking_for(role)}")
    print(f"  {'stt':13} {settings.stt_model}\n  {'tts':13} {settings.tts_model}\n")

    router = ModelRouter(settings)
    for role in ROLES:
        await check(f"{role}: plain reply", plain(router, role))
    await check("teacher_fast: probe turn (tool + stream)", probe_turn(router))
    await check("teacher: SOCRATIC_PROBE turn via TeacherAgent", teacher_probe_turn(router))
    await check("qa_vision: image + JSON", vision(router))
    await check("deep_grader: JSON", structured(router, "deep_grader"))
    await check("scribe_fast: JSON", structured(router, "scribe_fast"))
    await check("speech: TTS -> STT", speech_round_trip(settings))

    await router.aclose()
    width = max(len(n) for n, _, _ in RESULTS)
    for name, ok, note in RESULTS:
        print(f"{'PASS' if ok else 'FAIL'}  {name:{width}}  {note}")
    failed = sum(not ok for _, ok, _ in RESULTS)
    print(f"\n{len(RESULTS) - failed}/{len(RESULTS)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
