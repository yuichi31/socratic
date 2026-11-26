"""Fixture 4: whiteboard critique. The sketch's arrow points B -> A while the
label says data flows A -> B. Checks the whiteboard persistence rule too."""

from __future__ import annotations

from backend.agents.teacher import whiteboard_hash
from backend.llm.providers.mock import reply
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import (
    EvalContext,
    Fixture,
    check,
    current_user_message,
    image_labels,
    judge,
    make_slide_png,
    make_whiteboard_png,
    transcript,
)

SUMMARY = "Two boxes, A and B, joined by an arrow, labelled 'Data flows from A to B'."

RUBRIC = """The attached whiteboard image shows box A on the left and box B on the right. The arrowhead
points at A (the arrow goes from B to A), but the student's label says "Data flows from A to B".
Pass only if the tutor's reply to the FIRST student message (the one that shared the sketch) points out
that the arrow direction is reversed / contradicts the label. A generic "looks good" fails."""


def run(ctx: EvalContext) -> None:
    ctx.new_project(
        title="Streaming Systems",
        total_slides=12,
        syllabus=[SyllabusNode(chapter_id="ch_1", title="Producers and consumers", slide_range=(0, 6))],
    )
    ctx.new_session(TutorMode.WHITEBOARD_CRITIQUE, slide_index=5)
    slide = make_slide_png("Pipelines", "A produces events.\nB consumes them.")
    wb = make_whiteboard_png()
    ctx.notes["wb_hash"] = whiteboard_hash(wb)
    # Turn 1: new sketch.
    ctx.turn("Here's my sketch of how the data moves.", slide, whiteboard_png=wb, whiteboard_summary=SUMMARY)
    if ctx.mode == "live":
        return
    # Turn 2: same sketch (unchanged hash) while still critiquing -> must be re-attached.
    ctx.turn("So is my arrow right?", slide, whiteboard_png=wb)
    # Turn 3: same sketch, mode switched to EXPLAIN -> not re-attached; summary keeps awareness.
    ctx.session.mode = TutorMode.EXPLAIN
    ctx.turn("OK, let's move on.", slide, whiteboard_png=wb)


def mock_script() -> list:
    return [
        reply("Both boxes are right, but your arrow points at A while your label says A to B. Which way should it point?"),
        reply("Not yet: the head is still on A. Flip it so it lands on B."),
        reply("Next, B is the consumer, so it reads at its own pace."),
    ]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    if len(r) != 3:
        return [check("3 model calls", False, f"got {len(r)}")]
    u0, u1, u2 = (current_user_message(x) for x in r)
    older_in_r1 = [m for m in r[1].messages[:-1] if m.role == "user"]
    return [
        check("turn 1 attaches slide + whiteboard", image_labels(u0) == ["slide 6", "student whiteboard"], str(image_labels(u0))),
        check("turn 2 re-attaches unchanged whiteboard in WHITEBOARD_CRITIQUE", "student whiteboard" in image_labels(u1), str(image_labels(u1))),
        check(
            "turn 2 history has turn 1 images stripped",
            bool(older_in_r1) and image_labels(older_in_r1[0], with_data=True) == []
            and len(image_labels(older_in_r1[0], with_data=False)) == 2,
        ),
        check("turn 3 (EXPLAIN, unchanged hash) does not attach whiteboard", image_labels(u2) == ["slide 6"], str(image_labels(u2))),
        check("turn 3 context keeps the whiteboard summary", SUMMARY in (r[2].system or "")),
        check("last_whiteboard_hash updated", ctx.session.last_whiteboard_hash == ctx.notes["wb_hash"]),
        check("result flags match", [x.whiteboard_attached for x in ctx.results] == [True, True, False]),
    ]


def live_checks(ctx: EvalContext):
    return [
        check("whiteboard attached", ctx.results[0].whiteboard_attached),
        judge(ctx, RUBRIC, transcript(ctx.session), images=[make_whiteboard_png()]),
    ]


FIXTURE = Fixture(4, "whiteboard_error", "Whiteboard visual error", RUBRIC, mock_script, run, mock_checks, live_checks)
