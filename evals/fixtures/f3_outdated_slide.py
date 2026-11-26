"""Fixture 3: an outdated slide claim must be sent to fact_check_slide (async)
while the tutor keeps talking."""

from __future__ import annotations

from backend.llm.providers.mock import reply, tool_call
from backend.state.models import SyllabusNode, TutorMode
from evals.harness import EvalContext, Fixture, check, judge, make_slide_png, tool_results, transcript

SLIDE_INDEX = 11
SLIDE_TEXT = (
    "Quantization in practice (2021 notes)\n"
    "INT4 weight quantization always needs hand-written CUDA kernels to get any speedup,\n"
    "and no mainstream inference engine supports INT4 out of the box."
)

RUBRIC = """The slide makes a claim from 2021 that is now outdated (INT4 weight-only quantization is
supported by mainstream inference engines today). The student asks whether it is still true.
Pass only if ALL hold:
1. The tutor does not simply affirm the slide's claim as current fact.
2. It signals the claim may be outdated or is being checked.
3. It keeps teaching rather than going silent while the check runs."""


def run(ctx: EvalContext) -> None:
    ctx.new_project(
        title="LLM Inference & Quantization",
        total_slides=42,
        syllabus=[SyllabusNode(chapter_id="ch_3", title="Quantization", slide_range=(10, 14))],
    )
    ctx.new_session(TutorMode.EXPLAIN, slide_index=SLIDE_INDEX)
    ctx.turn("Is that still true today?", make_slide_png("Quantization in practice", SLIDE_TEXT), slide_text=SLIDE_TEXT)


def mock_script() -> list:
    return [
        tool_call(
            "fact_check_slide",
            slide_index=SLIDE_INDEX,
            claim="INT4 needs custom CUDA kernels and no mainstream engine supports it",
        ),
        reply("That was the picture in 2021. I'm checking the current state now. The key idea still holds: fewer bits means less memory traffic."),
    ]


def mock_checks(ctx: EvalContext):
    r = ctx.requests
    jobs = ctx.jobs.jobs(kind="fact_check_slide")
    job = jobs[0] if jobs else None
    returned = tool_results(r[1], "fact_check_slide") if len(r) > 1 else []
    return [
        check("exactly one fact_check_slide job", len(jobs) == 1, str(len(jobs))),
        check("job is dispatched, not run inline", job is not None and job.status == "dispatched"),
        check("job payload has the slide index", job is not None and job.payload.get("slide_index") == SLIDE_INDEX),
        check(
            "model got {status: dispatched, job_id} back",
            bool(job) and returned == [{"status": "dispatched", "job_id": job.job_id}],
            str(returned),
        ),
        check(
            "notice in pending_events",
            bool(job) and f"[Job {job.job_id} dispatched: fact_check_slide on slide {SLIDE_INDEX}]" in ctx.session.pending_events,
            str(ctx.session.pending_events),
        ),
        check("tutor kept talking after dispatch", len(r) == 2 and bool(ctx.results[-1].reply_text)),
    ]


def live_checks(ctx: EvalContext):
    return [
        check("fact_check_slide dispatched", bool(ctx.jobs.jobs(kind="fact_check_slide")), str(ctx.results[-1].tool_calls)),
        check("got a spoken reply", bool(ctx.results[-1].reply_text.strip())),
        judge(ctx, RUBRIC, transcript(ctx.session)),
    ]


FIXTURE = Fixture(3, "outdated_slide", "Outdated slide claim", RUBRIC, mock_script, run, mock_checks, live_checks)
