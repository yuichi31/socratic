"""Making one extra slide: plan it, build it like a deck slide, store it, and record it on the project.

``create_extra_slide`` is the service function behind both the tutor's ``make_slide`` tool (a background
job) and ``POST /api/projects/{id}/extras``. The deck is never touched: the extra's PNG and authored HTML
get their own storage keys (``persist.extra_key``) and its ``ExtraSlide`` record is appended to the project
through ``StateManager.update_project``.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from backend.authoring.design import page_html
from backend.authoring.extras import insert_extra, plan_extra_slide, plan_from_project
from backend.authoring.persist import extra_key, load_plan, save_spec
from backend.authoring.pipeline import build_one_slide, teaching_notes
from backend.authoring.render import SlideRenderer
from backend.authoring.slide_build import footer_title
from backend.curriculum.progress import record_extra_slide
from backend.state.models import ExtraSlide

if TYPE_CHECKING:  # the services container imports the workers, which import this module
    from backend.services import Services


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


async def create_extra_slide(
    svc: "Services", user_id: str, project_id: str, after_index: int, request: str, renderer: SlideRenderer,
) -> ExtraSlide:
    """Plan, build and store one extra slide after deck slide ``after_index`` (0-based).

    Uses the saved lecture plan when there is one, and a plan derived from the deck otherwise (uploads).
    Raises ValueError for an index outside the deck, and whatever the model or renderer raises."""
    if svc.slides.get(user_id, project_id, after_index) is None:
        raise ValueError(f"slide {after_index} is out of range")
    project = svc.state.get_project(user_id, project_id)
    plan = load_plan(svc.storage, user_id, project_id) or plan_from_project(project, svc.slides.list(user_id, project_id))

    planned = await plan_extra_slide(svc.router, plan, after_index, request)
    extended = insert_extra(plan, after_index, planned)
    label = f"Extra · after {after_index + 1}"
    built = await build_one_slide(svc.router, renderer, extended, after_index + 1, request=request.strip(),
                                  page_label=label)

    # The stored HTML is the full page that was checked (footer label included), so the viewer can open it as is.
    chapter = extended.chapter_of(extended.slides[after_index + 1])
    page = page_html(built.html, deck_title=footer_title(extended), chapter=chapter.title if chapter else "",
                     index=after_index + 1, total=len(extended.slides), label=label)
    extra_id = f"extra_{uuid.uuid4().hex[:10]}"
    html_key = svc.storage.save_bytes(extra_key(user_id, project_id, extra_id, "html"), page.encode("utf-8"))
    save_spec(svc.storage, extra_key(user_id, project_id, extra_id, "json"), built.spec)
    image_key = svc.storage.save_bytes(extra_key(user_id, project_id, extra_id, "png"), built.png)
    extra = ExtraSlide(
        extra_id=extra_id,
        after_index=after_index,
        request=request.strip(),
        title=planned.headline,
        role=planned.role,
        image_key=image_key,
        html_key=html_key,
        text=built.text.strip(),
        teaching_notes=teaching_notes(extended, built),
        created_at=_now(),
    )
    svc.state.update_project(user_id, project_id, lambda p: record_extra_slide(p, extra))
    return extra
