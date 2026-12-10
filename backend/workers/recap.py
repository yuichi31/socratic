"""prepare_recap: write the recap quiz for the span of slides the student is finishing.

Dispatched by the voice session as the student reaches the last slides of a
recap span (``RECAP_LEAD_SLIDES`` before its breakpoint), so the questions are
ready by the time the professor finishes the span and can still target the
misconceptions the student showed while it was taught.
"""

from __future__ import annotations

from typing import Any

from backend.jobs.registry import Job, JobContext


async def prepare_recap(job: Job, ctx: JobContext) -> dict[str, Any]:
    from backend.curriculum.service import CurriculumService  # imports Services, which imports the workers

    service = CurriculumService(ctx.services, ctx.session.user_id)
    assignment = await service.create_recap(ctx.session.project_id, int(job.payload["slide_index"]))
    return {
        "summary": f"{assignment.title}: {len(assignment.items)} questions ready",
        "assignment_id": assignment.assignment_id,
    }
