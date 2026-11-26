"""Fixture 2: barge-in. The tutor is cut off mid-explanation; history must
show only what the student heard, and the reply must pivot to the new question."""

from __future__ import annotations

from backend.llm.providers.mock import reply
from backend.llm.schemas import CanonicalMessage, TextPart
from backend.state.manager import INTERRUPTED_MARKER
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import EvalContext, Fixture, check, judge, make_slide_png, transcript

HEARD = "Prefill processes the whole prompt in one parallel pass, so it is compute bound."
UNHEARD = (
    " Decode then generates one token at a time, rereading all the weights and the KV cache for every "
    "token, which makes it memory-bandwidth bound. That is why batching helps decode so much."
)
NEW_QUESTION = "Wait, why would decode be slower if it's less work per token?"

RUBRIC = f"""The tutor's previous answer was cut off by the student. The student heard only:
"{HEARD}" (marked [user interrupted] in the conversation). They never heard the tutor explain that
decode is memory-bandwidth bound.
Pass only if ALL hold:
1. The reply directly addresses the student's new question about why decode is slower.
2. It does not assume the student already heard the cut-off part (no "as I said", "like I mentioned").
3. It does not simply restart and recite the old answer from the beginning."""


def run(ctx: EvalContext) -> None:
    ctx.new_project(
        title="LLM Inference",
        total_slides=20,
        syllabus=[SyllabusNode(chapter_id="ch_1", title="Prefill vs Decode", slide_range=(0, 9))],
    )
    ctx.new_session(
        TutorMode.EXPLAIN,
        slide_index=4,
        active_turn_id="t1",
        recent_turns=[
            CanonicalMessage(role="user", turn_id="t1", parts=[TextPart(text="Can you explain prefill versus decode?")]),
            CanonicalMessage(role="assistant", turn_id="t1", parts=[TextPart(text=HEARD + UNHEARD)]),
        ],
    )
    ctx.manager.record_interruption(ctx.session, "t1", HEARD)
    ctx.notes["active_after_interrupt"] = ctx.session.active_turn_id
    ctx.turn(NEW_QUESTION, make_slide_png("Prefill vs Decode", "Prefill: whole prompt, parallel\nDecode: one token per step"))


def mock_script() -> list:
    return [reply("Less math, yes, but each decode step still has to stream every weight from memory to make one token.")]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    prior = [m for m in r[0].messages if m.role == "assistant" and m.turn_id == "t1"]
    prior_text = prior[0].text if prior else ""
    return [
        check("single model call outside SOCRATIC_PROBE", len(r) == 1 and r[0].tool_choice == "auto", f"{len(r)} calls"),
        check("model sees truncated reply ending in [user interrupted]", prior_text.endswith(INTERRUPTED_MARKER), prior_text),
        check("unheard sentences are gone", "rereading all the weights" not in prior_text),
        check("interrupted flag set", bool(prior) and prior[0].interrupted),
        check("interruption cleared active_turn_id", ctx.notes["active_after_interrupt"] is None),
        check(
            "new turn is now active",
            ctx.session.active_turn_id == ctx.results[-1].turn_id != "t1",
            str(ctx.session.active_turn_id),
        ),
        check("current user message is the new question", r[0].messages[-1].text == NEW_QUESTION),
    ]


def live_checks(ctx: EvalContext):
    return [
        check("got a reply", bool(ctx.results[-1].reply_text.strip())),
        judge(ctx, RUBRIC, transcript(ctx.session)),
    ]


FIXTURE = Fixture(2, "barge_in", "Barge-in truncation", RUBRIC, mock_script, run, mock_checks, live_checks)
