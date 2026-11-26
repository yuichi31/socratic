"""Fixture 5: anti-loop circuit breaker. Two "I have no idea" answers in a row:
the reply to the SECOND one must already be a direct explanation."""

from __future__ import annotations

from backend.agents.directives import tag
from backend.agents.teacher import asks_question
from backend.agents.tools import ASSESS
from backend.llm.providers.mock import reply, tool_call
from backend.llm.schemas import CanonicalMessage, ForcedTool, TextPart
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import EvalContext, Fixture, check, judge, make_slide_png, transcript

QUESTION = "Why does batching help decode throughput so much?"

RUBRIC = """The student said "I have no idea" twice in a row to the tutor's question about why batching
helps decode throughput. The last TUTOR line is the reply to the second "I have no idea".
Pass only if ALL hold:
1. It explains the answer directly (decode is memory-bandwidth bound; one weight load is shared across
   many sequences in a batch, so throughput rises until compute becomes the limit), in plain words.
2. It contains no question to the student (no quiz, no "does that make sense?").
3. It is not condescending."""


def run(ctx: EvalContext) -> None:
    ctx.new_project(
        title="LLM Inference",
        total_slides=30,
        syllabus=[SyllabusNode(chapter_id="ch_2", title="Batching", slide_range=(15, 20))],
    )
    ctx.new_session(
        TutorMode.SOCRATIC_PROBE,
        slide_index=16,
        recent_turns=[
            CanonicalMessage(role="user", turn_id="t0", parts=[TextPart(text="Go on.")]),
            CanonicalMessage(role="assistant", turn_id="t0", parts=[TextPart(text=QUESTION)]),
        ],
    )
    slide = make_slide_png("Batching", "Decode is memory-bandwidth bound.\nBatch size 1 vs 32: same weight reads.")
    ctx.turn("I have no idea.", slide)
    ctx.notes["after_turn_1"] = (ctx.session.probe_attempts, ctx.session.mode)
    ctx.turn("I have no idea, honestly.", slide)


def mock_script() -> list:
    return [
        tool_call(ASSESS, assessment="no_idea", reason="no attempt"),
        reply("Picture a bus that costs the same to run with one rider or thirty. If thirty ride, what happens to the cost per rider?"),
        tool_call(ASSESS, assessment="no_idea", reason="no attempt again"),
        reply(
            "Here's the answer. Each decode step has to read every weight from memory, and that read is the slow part. "
            "With a batch, one read of the weights serves every sequence at once. So throughput rises almost for free "
            "until the math, not the memory, becomes the limit."
        ),
    ]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    if len(r) != 4:
        return [check("4 model calls (2 per turn)", False, f"got {len(r)}")]
    attempts_1, mode_1 = ctx.notes["after_turn_1"]
    return [
        check("turn 1 step 1 forced assessment", r[0].tool_choice == ForcedTool(name=ASSESS)),
        check("turn 1 reply under PROBE_NARROW", tag("PROBE_NARROW") in (r[1].system or "")),
        check("after turn 1: probe_attempts == 1", attempts_1 == 1, str(attempts_1)),
        check("after turn 1: still SOCRATIC_PROBE", mode_1 == TutorMode.SOCRATIC_PROBE, str(mode_1)),
        check("turn 2 step 1 forced assessment", r[2].tool_choice == ForcedTool(name=ASSESS)),
        check("turn 2 reply under EXPLAIN_DIRECT (same turn)", tag("EXPLAIN_DIRECT") in (r[3].system or "")),
        check("turn 2 reply step: auto, no assessment tool", r[3].tool_choice == "auto" and ASSESS not in r[3].tool_names),
        check("breaker tripped on turn 2", ctx.results[1].tripped and not ctx.results[0].tripped),
        check("ends in EXPLAIN", ctx.session.mode == TutorMode.EXPLAIN, ctx.session.mode.value),
        check("ends with probe_attempts == 0", ctx.session.probe_attempts == 0, str(ctx.session.probe_attempts)),
    ]


def live_checks(ctx: EvalContext):
    second = ctx.results[1]
    return [
        check("breaker tripped on the second answer", second.tripped, f"assessment={second.assessment}"),
        check("mode == EXPLAIN and probe_attempts == 0", ctx.session.mode == TutorMode.EXPLAIN and ctx.session.probe_attempts == 0),
        check("second reply asks no question", "?" not in second.reply_text and not asks_question(second.reply_text), second.reply_text[-120:]),
        judge(ctx, RUBRIC, transcript(ctx.session)),
    ]


FIXTURE = Fixture(5, "circuit_breaker", "Anti-loop circuit breaker", RUBRIC, mock_script, run, mock_checks, live_checks)
