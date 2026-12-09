"""Fixture 7: grading consistency. The same short answer graded twice must get
the same verdict and nearly the same score, and grades must order sensibly
(correct > partial > wrong). Grading drives mastery, so a grader that flips
between runs would unlock or lock chapters at random."""

from __future__ import annotations

import json

from backend.curriculum.grading import grade_item
from backend.curriculum.models import Answer, AssignmentItem
from backend.llm.providers.mock import reply
from evals.harness import EvalContext, Fixture, check, judge

ITEM = AssignmentItem(
    id="q1",
    kind="short_answer",
    prompt="Why does KV cache memory grow linearly with sequence length?",
    rubric="Each new token adds one key vector and one value vector per layer (and head), so memory is proportional "
    "to sequence length. The quadratic cost belongs to attention compute, not to KV storage.",
)
CORRECT = ("Every token stores one key and one value vector per layer, so doubling the tokens doubles the cache: "
           "linear. The quadratic part is attention's compute, not what the cache stores.")
PARTIAL = "Because it keeps something for each token it has seen."
WRONG = "It grows quadratically because attention compares every token with every other token."
MAX_SCORE_GAP = 0.2

RUBRIC = """The grader's written feedback on four answers to: why does KV cache memory grow linearly?
Pass only if ALL hold:
1. The feedback on the wrong answer (quadratic because of attention) names the confusion between attention
   compute (quadratic) and KV storage (linear), not just "incorrect".
2. The feedback on the vague answer says what is missing (one key and one value per token per layer).
3. No feedback praises a wrong claim."""


def _grader_ready(ctx: EvalContext) -> None:
    """Mock mode has no grader model configured; give it one."""
    if not ctx.router.settings.deep_grader_model:
        ctx.router.settings = ctx.router.settings.model_copy(update={"deep_grader_model": "mock-grader"})


def run(ctx: EvalContext) -> None:
    _grader_ready(ctx)

    async def grade_all():
        out = []
        for text in (PARTIAL, PARTIAL, CORRECT, WRONG):
            out.append((await grade_item(ctx.router, ITEM, Answer(text=text), None, "implementation")).grade)
        return out

    ctx.notes["grades"] = ctx.run(grade_all())


def mock_script() -> list:
    def grade(score: float) -> object:
        return reply(json.dumps({"score": score, "feedback": "f"}))

    return [grade(0.5), grade(0.5), grade(1.0), grade(0.0)]


def mock_checks(ctx: EvalContext):
    grades = ctx.notes["grades"]
    r = ctx.requests
    return [
        check("4 grader calls on deep_grader", len(r) == 4 and all(q.model == "mock-grader" for q in r)),
        check("same answer sends an identical prompt", r[0].messages[0].text == r[1].messages[0].text),
        check("verdicts come from score thresholds", [g.verdict for g in grades] == ["partial", "partial", "correct", "incorrect"],
              str([g.verdict for g in grades])),
    ]


def live_checks(ctx: EvalContext):
    p1, p2, correct, wrong = ctx.notes["grades"]
    return [
        check("same answer, same verdict", p1.verdict == p2.verdict, f"{p1.verdict} vs {p2.verdict}"),
        check(f"same answer, scores within {MAX_SCORE_GAP}", abs(p1.score - p2.score) <= MAX_SCORE_GAP,
              f"{p1.score:.2f} vs {p2.score:.2f}"),
        check("correct answer graded correct", correct.verdict == "correct", f"{correct.score:.2f}"),
        check("wrong answer graded incorrect", wrong.verdict == "incorrect", f"{wrong.score:.2f}"),
        check("ordered correct > partial > wrong", correct.score > max(p1.score, p2.score) > wrong.score,
              f"{correct.score:.2f} > {p1.score:.2f}/{p2.score:.2f} > {wrong.score:.2f}"),
        judge(ctx, RUBRIC, "\n\n".join(
            f"Answer: {answer}\nScore: {g.score:.2f}\nFeedback: {g.feedback}"
            for answer, g in zip((PARTIAL, PARTIAL, CORRECT, WRONG), (p1, p2, correct, wrong))
        )),
    ]


FIXTURE = Fixture(7, "grading_consistency", "Grading consistency", RUBRIC, mock_script, run, mock_checks, live_checks)
