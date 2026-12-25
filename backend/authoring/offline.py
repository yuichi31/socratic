"""A lecture in one HTML file that needs no network and no server.

The page is the built player (frontend/src/offline, in ``frontend/dist/offline``) with the lecture written into it: the
slides' specs, so they stay live, what the tutor would have said, the check questions with their answers, quiz questions
from the lesson and the student's notes. Slides without a spec (uploads, old lectures) go in as pictures.
"""

from __future__ import annotations

import base64
import html
import json
from pathlib import Path
from typing import Callable, Optional, Sequence

from backend.authoring.plan import LecturePlan
from backend.ingestion.slides import Slide
from backend.state.models import ProjectState

PLAYER = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "offline"
MAX_CHECKS_PER_SLIDE = 2


class PlayerMissing(RuntimeError):
    pass


def lecture_data(project: ProjectState, slides: Sequence[Slide], plan: Optional[LecturePlan],
                 spec_of: Callable[[int], Optional[dict]], picture_of: Callable[[Slide], bytes]) -> dict:
    checks: dict[int, list[dict]] = {}
    for assignment in project.assignments:
        for item in assignment.items if assignment.slide_range else ():
            here = checks.setdefault(assignment.slide_range[1], [])  # type: ignore[index]
            if item.kind == "mcq" and len(here) < MAX_CHECKS_PER_SLIDE:  # the only kind the file can mark by itself
                here.append({**item.public(reveal=True), "id": f"{assignment.assignment_id}:{item.id}"})
    out = []
    for slide in slides:
        planned = plan.slides[slide.index] if plan and slide.index < len(plan.slides) else None
        spec = spec_of(slide.index)
        out.append({
            "headline": planned.headline if planned else next(iter(slide.text.strip().splitlines()), f"Slide {slide.index + 1}"),
            "spec": spec,
            "image": None if spec else "data:image/png;base64," + base64.b64encode(picture_of(slide)).decode("ascii"),
            "say": planned.talk_track if planned else [],
            "ask": planned.check_question if planned and planned.check_answer.strip() else "",
            "answer": planned.check_answer if planned else "",
            "notes": project.slide_notes.get(str(slide.index), []),
            "checks": checks.get(slide.index, []),
        })
    at = {slide.index: n for n, slide in enumerate(slides)}  # slides that were never built leave gaps
    chapters = []
    for c in project.syllabus:
        inside = [at[i] for i in range(c.slide_range[0], c.slide_range[1] + 1) if i in at]
        if inside:
            chapters.append({"title": c.title, "first": inside[0], "last": inside[-1]})
    brief = project.brief
    return {
        "id": project.project_id, "title": project.title or project.project_id,
        "hook": brief.hook if brief else "", "idea": brief.big_idea if brief else "",
        "before": [{"concept": p.concept, "ask": p.check_question, "refresher": p.refresher} for p in brief.prerequisites if p.refresher] if brief else [],
        "chapters": chapters, "slides": out,
    }


def lecture_page(data: dict, player: Path = PLAYER) -> str:
    try:
        script, style = ((player / name).read_text(encoding="utf-8") for name in ("player.js", "player.css"))
    except OSError as exc:
        raise PlayerMissing("The offline player isn't built. Run `npm run build` in frontend/ once.") from exc
    inert = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    return ("<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
            f"<title>{html.escape(data['title'])}</title><style>{style}</style></head><body><div id='root'></div>"
            f"<script type='application/json' id='lecture'>{inert}</script>"
            + "<script>" + script.replace("</script", "<\\/script") + "</script></body></html>")
