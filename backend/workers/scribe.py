"""Scribe Agent: study notes during the session, a summary when it ends.

Notes (job ``scribe_notes``): every NOTES_EVERY_TURNS turns, and when the
student moves to another chapter, the new stretch of conversation goes to
``scribe_fast``, which returns 0-5 new bullets. They are merged under the
chapter's heading in ``ProjectState.notes_markdown`` by a pure function, so
the model never rewrites (or loses) notes it already wrote.

Summary (``summarize_session``): when a session closes, the whole session's
conversation plus the previous summary become the new ``rolling_summary``
that the tutor reads at the start of the next session.
"""

from __future__ import annotations

import re
from typing import Iterable, Optional, Sequence

from pydantic import BaseModel, Field

from backend.curriculum.progress import merge_slide_notes
from backend.jobs.registry import Job, JobContext
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import ProjectState
from backend.workers import prompts

NOTES_EVERY_TURNS = 4
MAX_TRANSCRIPT_CHARS = 14_000  # ~3.5k tokens; the start of a very long session is dropped first
GENERAL_HEADING = "General"


class NoteBullets(BaseModel):
    bullets: list[str] = Field(default_factory=list)
    diagram_mermaid: str = ""


class SessionSummary(BaseModel):
    summary: str


NOTES_SCHEMA = {
    "type": "object",
    "properties": {
        "bullets": {"type": "array", "items": {"type": "string"}},
        "diagram_mermaid": {"type": "string"},
    },
    "required": ["bullets"],
}
SUMMARY_SCHEMA = {"type": "object", "properties": {"summary": {"type": "string"}}, "required": ["summary"]}


# pure helpers


def format_transcript(lines: Iterable[tuple[str, str]], max_chars: int = MAX_TRANSCRIPT_CHARS) -> str:
    """``(speaker, text)`` pairs -> "Student: ... / Tutor: ..." text, keeping the most recent part."""
    text = "\n".join(f"{speaker}: {said.strip()}" for speaker, said in lines if said.strip())
    return text if len(text) <= max_chars else "...\n" + text[-max_chars:]


def section_bullets(markdown: str, heading: str) -> list[str]:
    match = _section(markdown, heading)
    if not match:
        return []
    return [line[2:].strip() for line in match.group(2).splitlines() if line.startswith("- ")]


def merge_notes(markdown: str, heading: str, bullets: Sequence[str]) -> str:
    """Append new bullets under ``## heading`` (created at the end if missing).
    Exact duplicates (ignoring case and trailing punctuation) are skipped."""
    seen = {_norm(b) for b in section_bullets(markdown, heading)}
    fresh = []
    for bullet in bullets:
        text = " ".join(bullet.replace("\n", " ").split()).lstrip("-* ").strip()
        if text and _norm(text) not in seen:
            seen.add(_norm(text))
            fresh.append(f"- {text}")
    if not fresh:
        return markdown
    match = _section(markdown, heading)
    if match is None:
        prefix = markdown.rstrip() + "\n\n" if markdown.strip() else ""
        return f"{prefix}## {heading}\n" + "\n".join(fresh) + "\n"
    body = match.group(2).rstrip("\n")
    new_body = (body + "\n" if body else "") + "\n".join(fresh) + "\n"
    return markdown[: match.start(2)] + new_body + ("\n" if match.end(2) < len(markdown) else "") + markdown[match.end(2):].lstrip("\n")


def merge_diagram_note(markdown: str, heading: str, mermaid: str) -> str:
    """Append a compact fenced ```mermaid diagram block under ``## heading`` once if clean and new."""
    clean = mermaid.strip()
    if clean.startswith("```"):
        clean = re.sub(r"^```(?:mermaid)?\s*|\s*```$", "", clean, flags=re.IGNORECASE | re.DOTALL).strip()
    if not clean or not re.match(r"^(?:flowchart|graph|sequenceDiagram|classDiagram)\b", clean):
        return markdown
    fence = f"```mermaid\n{clean}\n```"
    if clean in markdown:
        return markdown
    match = _section(markdown, heading)
    if match is None:
        prefix = markdown.rstrip() + "\n\n" if markdown.strip() else ""
        return f"{prefix}## {heading}\n{fence}\n"
    body = match.group(2).rstrip("\n")
    new_body = (body + "\n\n" if body else "") + fence + "\n"
    return markdown[: match.start(2)] + new_body + ("\n" if match.end(2) < len(markdown) else "") + markdown[match.end(2):].lstrip("\n")


def _section(markdown: str, heading: str) -> Optional[re.Match]:
    """Group 1: the ``## heading`` line; group 2: its body, up to the next ``## ``."""
    return re.search(rf"^(## {re.escape(heading)}[ \t]*\n)((?:(?!^## ).*\n?)*)", markdown, re.MULTILINE)


def _norm(text: str) -> str:
    return re.sub(r"[\s.!?;:]+$", "", text.strip().lower())


def progress_lines(project: ProjectState) -> str:
    lines = [f"- {c.title} (slides {c.slide_range[0] + 1}-{c.slide_range[1] + 1}): {c.mastery_status}"
             for c in project.syllabus]
    for m in project.open_misconceptions[-5:]:
        lines.append(f"- open misconception: {m.description}")
    lines.append(f"- stopped at slide {project.last_slide_index + 1}")
    return "\n".join(lines)


# model calls


async def write_notes(job: Job, ctx: JobContext) -> dict:
    services, session = ctx.services, ctx.session
    transcript: str = job.payload.get("transcript", "")
    if not transcript.strip():
        return {"summary": "nothing new to note", "added": 0}
    project = services.state.get_project(session.user_id, session.project_id)
    if project.notes_mode == "manual":
        return {"summary": "auto-notes paused (manual mode)", "added": 0}
    chapter = project.chapter(job.payload.get("chapter_id") or "") if job.payload.get("chapter_id") else None
    heading = chapter.title if chapter else GENERAL_HEADING
    slide_index = job.payload.get("slide_index")
    notes = await generate_json(
        services.router, "scribe_fast",
        [TextPart(text=prompts.notes_prompt(heading, section_bullets(project.notes_markdown, heading), transcript))],
        NOTES_SCHEMA, NoteBullets, system=prompts.SCRIBE_SYSTEM, purpose="scribe.notes",
    )
    bullets = [b for b in notes.bullets if b.strip()][:5]
    mermaid = (notes.diagram_mermaid or "").strip()

    def merge(p: ProjectState) -> int:
        before = p.notes_markdown
        p.notes_markdown = merge_notes(p.notes_markdown, heading, bullets)
        if mermaid:
            p.notes_markdown = merge_diagram_note(p.notes_markdown, heading, mermaid)
        if isinstance(slide_index, int) and slide_index >= 0 and bullets:
            merge_slide_notes(p, slide_index, bullets)
        return p.notes_markdown.count("\n- ") - before.count("\n- ")

    updated, added = services.state.update_project(session.user_id, session.project_id, merge)
    try:
        from backend.authoring.export import sync_local_notes

        sync_local_notes(updated, services.storage, services.slides.list(session.user_id, session.project_id))
    except Exception:
        pass
    return {"summary": f"{added} note(s) added under {heading}", "added": added}


async def summarize_session(services, project: ProjectState, lines: Sequence[tuple[str, str]]) -> Optional[str]:
    """New rolling summary for ``project`` after a session, or None if nothing happened."""
    if not any(speaker == "Student" for speaker, _ in lines):
        return None
    result = await generate_json(
        services.router, "scribe_fast",
        [TextPart(text=prompts.summary_prompt(project.rolling_summary, format_transcript(lines), progress_lines(project)))],
        SUMMARY_SCHEMA, SessionSummary, system=prompts.SCRIBE_SYSTEM, purpose="scribe.summary",
    )
    return result.summary.strip() or None
