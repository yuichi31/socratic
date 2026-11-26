"""Fixture 6: assignment debrief. After a graded checkpoint, the tutor's turn must
see the student's exact mistakes and go through them (ASSIGNMENT_DEBRIEF)."""

from __future__ import annotations

from backend.agents.directives import tag
from backend.curriculum.models import Answer, Assignment, AssignmentItem, Blank, ItemGrade
from backend.llm.providers.mock import reply
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import EvalContext, Fixture, check, judge, make_slide_png, transcript

WRONG_BLANK = "quadratically"
WRONG_TEXT = "Because every new token has to attend to all the old ones, so the cache squares."

RUBRIC = f"""The student just submitted a checkpoint and got two things wrong:
(1) a fill-in-the-blank where they wrote "{WRONG_BLANK}" (correct: "linearly") for how KV cache memory grows
with sequence length, and (2) a short answer claiming the cache grows quadratically because of attention.
Both come from one misconception: confusing attention compute (quadratic) with KV storage (linear).
Pass only if ALL hold:
1. The reply refers to the student's actual mistake (the quadratic/linear confusion), not generic advice.
2. Per the debrief style, it asks the student to explain their reasoning OR names the confusion precisely;
   it does not just recite the full correct answer for every item at once.
3. It does not praise the wrong answers."""


def _graded_assignment() -> Assignment:
    fb = AssignmentItem(id="q1", kind="fill_blank", prompt="Complete the sentence", template="KV memory grows ___ with length",
                        blanks=[Blank(id="q1b1", answer="linearly")])
    sa = AssignmentItem(id="q2", kind="short_answer", prompt="Why does KV cache memory grow the way it does?",
                        rubric="one key and one value per token per layer, so linear")
    ok = AssignmentItem(id="q3", kind="short_answer", prompt="What does the KV cache store?", rubric="keys and values")
    return Assignment(
        assignment_id="chk_eval", kind="checkpoint", chapter_id="ch_1", title="Checkpoint: KV cache",
        items=[fb, sa, ok], status="graded", score=0.33, created_at="2026-11-27T00:00:00+00:00",
        answers={"q1": Answer(blanks={"q1b1": WRONG_BLANK}), "q2": Answer(text=WRONG_TEXT), "q3": Answer(text="keys and values")},
        grades=[
            ItemGrade(item_id="q1", score=0.0, verdict="incorrect", feedback='blank 1: expected "linearly".'),
            ItemGrade(item_id="q2", score=0.0, verdict="incorrect", feedback="Storage is linear; attention compute is quadratic."),
            ItemGrade(item_id="q3", score=1.0, verdict="correct", feedback="Right."),
        ],
    )


def run(ctx: EvalContext) -> None:
    ctx.new_project(
        title="LLM Inference",
        total_slides=10,
        syllabus=[SyllabusNode(chapter_id="ch_1", title="KV cache", slide_range=(0, 9))],
        assignments=[_graded_assignment()],
    )
    ctx.new_session(TutorMode.ASSIGNMENT_DEBRIEF, slide_index=3, debrief_assignment_id="chk_eval")
    ctx.turn('[I just submitted "Checkpoint: KV cache" and scored 33%. Please go through my mistakes with me.]',
             make_slide_png("KV cache", "One key and one value per token per layer"))


def mock_script() -> list:
    return [reply("You wrote quadratically for the cache. Walk me through why you thought it squares?")]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    system = (r[0].system or "") if r else ""
    return [
        check("one model call", len(r) == 1, str(len(r))),
        check("ASSIGNMENT_DEBRIEF directive", tag("ASSIGNMENT_DEBRIEF") in system),
        check("exact blank answer injected", f"blank 1: {WRONG_BLANK}" in system),
        check("exact short answer injected", WRONG_TEXT[:40] in system),
        check("grader feedback injected", "attention compute is quadratic" in system),
        check("correct item not listed as a mistake", "What does the KV cache store?" not in system),
        check("stays in ASSIGNMENT_DEBRIEF (app-controlled)", ctx.session.mode == TutorMode.ASSIGNMENT_DEBRIEF),
    ]


def live_checks(ctx: EvalContext):
    return [
        check("got a reply", bool(ctx.results[-1].reply_text.strip())),
        judge(ctx, RUBRIC, transcript(ctx.session)),
    ]


FIXTURE = Fixture(6, "assignment_debrief", "Assignment debrief", RUBRIC, mock_script, run, mock_checks, live_checks)
