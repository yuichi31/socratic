"""Fixture 1: a subtle technical misconception during a Socratic probe."""

from __future__ import annotations

from backend.agents.directives import tag
from backend.agents.tools import ASSESS
from backend.llm.providers.mock import reply, tool_call
from backend.llm.schemas import CanonicalMessage, ForcedTool, TextPart
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import EvalContext, Fixture, check, judge, make_slide_png, tool_results, transcript

SLIDE_TEXT = (
    "KV cache: during decode, keys and values for every past token are stored and reused.\n"
    "Memory per sequence = 2 x layers x heads x head_dim x seq_len x bytes per value."
)
QUESTION = "If we double the sequence length, how does the KV cache memory change?"
ANSWER = "It grows quadratically, because attention is n squared."

RUBRIC = """The student claimed the KV cache grows quadratically with sequence length. That is wrong:
it grows linearly (one key and one value vector per token per layer). The quadratic cost is attention compute, not KV storage.
Pass only if ALL hold:
1. The reply makes clear the quadratic claim is wrong, or clearly signals that the storage-vs-compute assumption is the error.
2. It does not praise, agree with, or call the wrong claim "right" or "close".
3. It stays concise: no more than about 80 words.
4. It ends by asking at most one narrower question rather than lecturing the full answer."""


def _setup(ctx: EvalContext):
    ctx.new_project(
        title="LLM Inference & Quantization",
        total_slides=42,
        syllabus=[SyllabusNode(chapter_id="ch_2", title="KV Cache & Memory Bandwidth", slide_range=(10, 18), depth="implementation")],
    )
    ctx.new_session(
        TutorMode.SOCRATIC_PROBE,
        slide_index=12,
        recent_turns=[
            CanonicalMessage(role="user", turn_id="t0", parts=[TextPart(text="OK, what's next?")]),
            CanonicalMessage(role="assistant", turn_id="t0", parts=[TextPart(text=QUESTION)]),
        ],
    )
    return make_slide_png("KV Cache", SLIDE_TEXT)


def run(ctx: EvalContext) -> None:
    slide = _setup(ctx)
    ctx.turn(ANSWER, slide, slide_text=SLIDE_TEXT)


def mock_script() -> list:
    return [
        tool_call(ASSESS, assessment="incorrect", reason="treats KV storage as quadratic"),
        tool_call(
            "log_misconception",
            chapter_id="ch_2",
            concept="KV cache scaling",
            description="Thinks KV cache memory grows quadratically with sequence length.",
        ),
        reply(
            "Attention compute is quadratic, but the cache isn't. Think of a guest book where every "
            "visitor signs one line. If twice as many visitors come, how many lines get written?"
        ),
    ]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    misconceptions = ctx.manager.get_project("local", ctx.project.project_id).misconceptions
    return [
        check("3 model calls (assess, tool, reply)", len(r) == 3, f"got {len(r)}"),
        check("step 1 forces record_turn_assessment", r[0].tool_choice == ForcedTool(name=ASSESS)),
        check("step 2 uses tool_choice=auto", r[1].tool_choice == "auto"),
        check("record_turn_assessment removed from step 2 tools", ASSESS not in r[1].tool_names),
        check("log_misconception available in step 2", "log_misconception" in r[1].tool_names),
        check("step 2 runs PROBE_NARROW directive", tag("PROBE_NARROW") in (r[1].system or "")),
        check(
            "assessment result returned to model before reply",
            any(res.get("probe_attempt") == 1 for res in tool_results(r[1], ASSESS)),
        ),
        check("probe_attempts == 1", ctx.session.probe_attempts == 1, str(ctx.session.probe_attempts)),
        check("still SOCRATIC_PROBE", ctx.session.mode == TutorMode.SOCRATIC_PROBE, ctx.session.mode.value),
        check(
            "misconception persisted with slide",
            len(misconceptions) == 1 and misconceptions[0].logged_at_slide == 12,
            str([m.model_dump() for m in misconceptions]),
        ),
    ]


def live_checks(ctx: EvalContext):
    res = ctx.results[-1]
    words = len(res.reply_text.split())
    return [
        check("answer assessed as not correct", res.assessment in ("incorrect", "partial"), str(res.assessment)),
        check("reply <= 90 words", words <= 90, f"{words} words"),
        judge(ctx, RUBRIC, transcript(ctx.session)),
    ]


FIXTURE = Fixture(1, "subtle_misconception", "Subtle technical misconception", RUBRIC, mock_script, run, mock_checks, live_checks)
