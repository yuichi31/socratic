"""Extra-slide worker: the ``make_slide`` job.

The tutor asks for a slide in the background ("show me another worked example"); this job makes it with
``create_extra_slide`` (plan, author, render, check, store) and tells the browser when it is ready, so the
student can open it. It needs a renderer, as building any slide does: without a browser the job fails with
the renderer's own message.
"""

from __future__ import annotations

from backend.authoring.extra_slides import create_extra_slide
from backend.jobs.registry import Job, JobContext


async def make_slide(job: Job, ctx: JobContext) -> dict:
    services, session = ctx.services, ctx.session
    request: str = job.payload["request"]
    after: int = int(job.payload["after_slide"])
    async with services.slide_renderer() as renderer:
        extra = await create_extra_slide(services, session.user_id, session.project_id, after, request, renderer)
    if ctx.client is not None:
        await ctx.client.show_extra_slide(extra)
    return {
        "summary": f'Extra slide "{extra.title}" is ready after slide {after + 1}.',
        "extra_id": extra.extra_id,
    }
