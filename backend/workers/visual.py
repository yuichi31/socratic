"""Visual Worker: the ``draw_diagram`` job.

  generate (teacher_fast, JSON: title/source/caption)
    -> clean the source (pure checks below)
    -> the browser renders it (Mermaid -> Excalidraw shapes, or SVG) and sends back a PNG
    -> vision check (qa_vision, JSON: pass/problems/fix)
    -> pass: save the diagram, tell the browser to pin it on the whiteboard
       fail: one retry with the problems and fix fed back; then drop it

Rendering happens in the browser because that is where the diagram is shown:
the PNG checked is exactly what the student will see, and the server needs no
Mermaid or SVG renderer.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, Field

from backend.jobs.registry import Job, JobContext
from backend.llm.schemas import ImagePart, TextPart
from backend.llm.structured import generate_json
from backend.state.models import Diagram, ProjectState
from backend.workers import prompts

MAX_ATTEMPTS = 2  # spec: at most one retry
MAX_SOURCE_CHARS = 60_000
MAX_SAVED_DIAGRAMS = 60
MERMAID_KINDS = ("flowchart", "graph", "sequencediagram", "classdiagram")


class DiagramError(RuntimeError):
    pass


class DiagramDraft(BaseModel):
    title: str = Field(min_length=1)
    source: str = Field(min_length=1)
    caption: str = ""


class DiagramVerdict(BaseModel):
    passed: bool = Field(alias="pass")
    problems: list[str] = Field(default_factory=list)
    fix: str = ""


DRAFT_SCHEMA = {
    "type": "object",
    "properties": {"title": {"type": "string"}, "source": {"type": "string"}, "caption": {"type": "string"}},
    "required": ["title", "source", "caption"],
}
VERDICT_SCHEMA = {
    "type": "object",
    "properties": {
        "pass": {"type": "boolean"},
        "problems": {"type": "array", "items": {"type": "string"}},
        "fix": {"type": "string"},
    },
    "required": ["pass", "problems", "fix"],
}


# pure checks


def strip_fences(source: str) -> str:
    text = source.strip()
    match = re.match(r"^```[a-zA-Z]*\s*\n(.*?)\n?```\s*$", text, re.DOTALL)
    return match.group(1).strip() if match else text


def clean_mermaid(source: str) -> str:
    text = strip_fences(source)
    text = re.sub(r"^%%\{.*?\}%%\s*", "", text, flags=re.DOTALL)  # init directives
    first = next((line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith("%%")), "")
    if not first.lower().replace(" ", "").startswith(MERMAID_KINDS):
        raise DiagramError(f"unsupported Mermaid diagram type: {first[:40]!r} (use flowchart, sequenceDiagram or classDiagram)")
    if len(text) > MAX_SOURCE_CHARS:
        raise DiagramError("Mermaid source too long")
    return text


_SVG_FORBIDDEN = [
    (re.compile(r"<script\b.*?</script\s*>", re.I | re.S), ""),
    (re.compile(r"<script\b[^>]*/>", re.I), ""),
    (re.compile(r"<(foreignObject|iframe|object|embed)\b.*?</\1\s*>", re.I | re.S), ""),
    (re.compile(r"<(foreignObject|iframe|object|embed)\b[^>]*/>", re.I), ""),
    (re.compile(r"[\s/]on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s/>]+)", re.I), " "),
    (re.compile(r"(href\s*=\s*)([\"'])\s*(javascript:|data:|file:|https?:|//)[^\"']*\2", re.I), r"\1\2#\2"),
    (re.compile(r"url\(\s*[\"']?\s*(?:javascript:|data:|https?:|//)[^)]*\)", re.I), "none"),
    (re.compile(r"@import[^;]*;?", re.I), ""),
]


def clean_svg(source: str) -> str:
    """Make model-written SVG safe and well-formed enough to render.

    The browser draws it as an image (scripts never run there anyway), but the
    source is also stored and re-sent, so anything active is removed.
    """
    text = strip_fences(source)
    start = text.lower().find("<svg")
    end = text.lower().rfind("</svg>")
    if start < 0 or end < 0:
        raise DiagramError("no <svg>...</svg> element in the output")
    text = text[start : end + len("</svg>")]
    if len(text) > MAX_SOURCE_CHARS:
        raise DiagramError("SVG source too long")
    for pattern, replacement in _SVG_FORBIDDEN:
        text = pattern.sub(replacement, text)
    head = text[: text.find(">") + 1]
    if "viewbox" not in head.lower():
        raise DiagramError("SVG has no viewBox")
    if "xmlns=" not in head.lower():
        text = re.sub(r"<svg\b", '<svg xmlns="http://www.w3.org/2000/svg"', text, count=1, flags=re.I)
    return text


def clean_source(fmt: str, source: str) -> str:
    return clean_mermaid(source) if fmt == "mermaid" else clean_svg(source)


def save_diagram(project: ProjectState, diagram: Diagram) -> None:
    project.diagrams = (project.diagrams + [diagram])[-MAX_SAVED_DIAGRAMS:]


# the job


async def draw_diagram(job: Job, ctx: JobContext) -> dict:
    if ctx.client is None:
        raise DiagramError("no browser connected to render the diagram")
    services, session = ctx.services, ctx.session
    fmt: str = job.payload.get("format", "mermaid")
    intent: str = job.payload["intent"]
    slide_index: int = job.payload.get("slide_index", session.current_slide_index)
    project = services.state.get_project(session.user_id, session.project_id)
    slide = services.slides.get(session.user_id, session.project_id, slide_index)
    chapter = project.chapter_for_slide(slide_index)

    previous: Optional[tuple[str, str, str]] = None
    problem = ""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        draft = await generate_json(
            services.router, "teacher_fast",
            [TextPart(text=prompts.diagram_prompt(
                intent, fmt, (slide.text if slide else "")[:1500], chapter.title if chapter else None,
                chapter.depth if chapter else None, previous,
            ))],
            DRAFT_SCHEMA, DiagramDraft, system=prompts.VISUAL_SYSTEM, purpose="visual.generate",
        )
        try:
            source = clean_source(fmt, draft.source)
        except DiagramError as exc:
            problem, previous = str(exc), (draft.source[:4000], str(exc), "")
            continue
        render = await ctx.client.request_render(job.job_id, attempt, fmt, source)
        if render.error or not render.png:
            problem = f"it could not be rendered: {render.error or 'no image'}"
            previous = (source, problem, "fix the syntax error")
            continue
        verdict = await generate_json(
            services.router, "qa_vision",
            [TextPart(text=prompts.diagram_qa_prompt(intent, draft.title)), ImagePart(data=render.png, label="diagram")],
            VERDICT_SCHEMA, DiagramVerdict, purpose="visual.qa",
        )
        if verdict.passed:
            diagram = Diagram(
                diagram_id=f"dgm_{uuid.uuid4().hex[:10]}", slide_index=slide_index, title=draft.title.strip(),
                caption=draft.caption.strip(), format=fmt, source=source,  # type: ignore[arg-type]
                created_at=datetime.now(timezone.utc).isoformat(),
            )
            services.state.update_project(session.user_id, session.project_id, lambda p: save_diagram(p, diagram))
            await ctx.client.show_diagram(job.job_id, attempt, diagram)
            return {
                "summary": f'"{diagram.title}" is now on the whiteboard. {diagram.caption}'.strip(),
                "diagram_id": diagram.diagram_id,
                "attempts": attempt,
            }
        problem = "; ".join(verdict.problems) or "failed the readability check"
        previous = (source, problem, verdict.fix)
    raise DiagramError(f"dropped after {MAX_ATTEMPTS} attempts ({problem})")
