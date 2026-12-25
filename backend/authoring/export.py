"""Export single diagrams as SVG and keep the Markdown notes in step. (The whole lecture as one file: ``offline.py``.)

All generated assets stay inside ``StorageBackend`` (``data/storage`` by default,
which is gitignored) and use zero external network resources so exported HTML,
SVG, PDF, and Markdown files work completely offline.
"""

from __future__ import annotations

import base64
import html as html_lib
import json
import re
from typing import Callable, Optional, Sequence

from backend.authoring.design import COLORS, DRAWN, SLIDE_H, SLIDE_W, TOKENS_CSS, sanitize_fragment, styles_for
from backend.authoring.slide_build import MAX_FOOTER_TITLE
from backend.ingestion.slides import Slide
from backend.state.models import ProjectState
from backend.storage.base import StorageBackend

_SVG_TOKEN = re.compile(r"<svg(?=[\s>])|</svg\s*>", re.I)
_VAR_RE = re.compile(r"var\(\s*(--[a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)", re.I)


def notes_key(user_id: str, project_id: str) -> str:
    return f"{user_id}/projects/{project_id}/notes.md"


def safe_download_filename(title: str, fallback: str, suffix: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", (title or "").strip()).strip(".-_")[:60]
    if not slug:
        slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", fallback).strip(".-_")[:60] or "deck"
    return f"{slug}{suffix}"


def _clip_footer_title(title: str) -> str:
    clean = (title or "").strip()
    if len(clean) <= MAX_FOOTER_TITLE:
        return clean
    cut = clean[:MAX_FOOTER_TITLE].rsplit(" ", 1)[0].rstrip(",:;-")
    return cut + "…"


def extract_slide_svg(fragment: str) -> Optional[str]:
    """The slide as an SVG: the whole drawing for one the engine drew, the main <svg> of an older hand-written one."""
    clean = sanitize_fragment(fragment)
    if not clean:
        return None
    if DRAWN in clean:
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SLIDE_W} {SLIDE_H}">'
            f"<style><![CDATA[{styles_for([clean])}]]></style>"
            f'<foreignObject width="{SLIDE_W}" height="{SLIDE_H}">{clean}</foreignObject></svg>'
        )

    candidates: list[str] = []
    depth = 0
    start: Optional[int] = None
    for match in _SVG_TOKEN.finditer(clean):
        tok = match.group(0).lower()
        if tok.startswith("<svg"):
            # Skip self-closing <svg .../>
            tag_end = clean.find(">", match.start())
            if tag_end != -1 and clean[tag_end - 1] == "/":
                continue
            if depth == 0:
                start = match.start()
            depth += 1
        elif depth > 0:
            depth -= 1
            if depth == 0 and start is not None:
                candidates.append(clean[start : match.end()])
                start = None

    if not candidates:
        return None

    svg = max(candidates, key=len)
    open_end = svg.find(">")
    if open_end == -1:
        return None
    open_tag = svg[: open_end + 1]
    body = svg[open_end + 1 :]

    def _resolve_var(m: re.Match[str]) -> str:
        name = m.group(1).lower()
        if name in COLORS:
            return COLORS[name]
        return m.group(0)

    open_tag = _VAR_RE.sub(_resolve_var, open_tag)
    body = _VAR_RE.sub(_resolve_var, body)

    if "xmlns=" not in open_tag.lower():
        open_tag = open_tag[:-1] + ' xmlns="http://www.w3.org/2000/svg">'
    if "--accent:" not in svg:
        style = (
            f"<style>{TOKENS_CSS}\n"
            "svg{background:var(--bg);font-family:var(--sans);color:var(--ink);}\n"
            "text{font-family:var(--sans);}</style>"
        )
        body = style + body
    return open_tag + body


def render_notes_markdown(project: ProjectState, slides: Sequence[Slide] = ()) -> str:
    """Compile a clean offline Markdown study document for the whole project."""
    title = project.title or project.project_id
    lines: list[str] = [f"# {title}", ""]

    if project.brief:
        b = project.brief
        has_brief = any([b.why, b.big_idea, b.hook, b.audience, b.prerequisites, b.objectives])
        if has_brief:
            lines.append("## Course Framing")
            lines.append("")
            if b.audience:
                lines.append(f"- **Audience:** {b.audience}")
            if b.big_idea:
                lines.append(f"- **Big idea:** {b.big_idea}")
            if b.why:
                lines.append(f"- **Why this matters:** {b.why}")
            if b.hook:
                lines.append(f"- **Opening hook:** {b.hook}")
            if b.objectives:
                lines.append("")
                lines.append("### Learning Objectives")
                for obj in b.objectives:
                    lines.append(f"- {obj}")
            if b.prerequisites:
                lines.append("")
                lines.append("### Assumed Prior Knowledge")
                for pre in b.prerequisites:
                    lines.append(f"- **{pre.concept}**")
                    if pre.why_needed:
                        lines.append(f"  - Needed for: {pre.why_needed}")
                    if pre.refresher:
                        lines.append(f"  - Refresher: {pre.refresher}")
                    if pre.check_question:
                        lines.append(f"  - Check yourself: {pre.check_question}")
            lines.append("")

    if project.syllabus:
        lines.append("## Syllabus & Mastery")
        lines.append("")
        for ch in project.syllabus:
            score_txt = f", score {ch.mastery_score}%" if ch.mastery_score else ""
            lines.append(
                f"### {ch.title} (Slides {ch.slide_range[0] + 1}–{ch.slide_range[1] + 1} · {ch.mastery_status}{score_txt})"
            )
            if ch.why:
                lines.append(f"- **Why:** {ch.why}")
            elif ch.summary:
                lines.append(f"- **Summary:** {ch.summary}")
            if ch.objectives:
                lines.append("- **Goals:** " + "; ".join(ch.objectives))
            if ch.prerequisites:
                lines.append("- **Builds on:** " + ", ".join(ch.prerequisites))
            if ch.misconceptions:
                lines.append("- **Watch out for:** " + "; ".join(ch.misconceptions))
            if ch.key_concepts:
                lines.append("- **Key concepts:** " + ", ".join(ch.key_concepts))
            lines.append("")

    slide_map = {s.index: s for s in slides}
    note_indices = sorted(
        int(k) for k, bullets in project.slide_notes.items() if k.isdigit() and bullets
    )
    if note_indices:
        lines.append("## Slide-by-Slide Notes")
        lines.append("")
        for idx in note_indices:
            bullets = project.slide_notes.get(str(idx), [])
            if not bullets:
                continue
            ch = project.chapter_for_slide(idx)
            heading = f"### Slide {idx + 1}" + (f" · {ch.title}" if ch else "")
            lines.append(heading)
            for bullet in bullets:
                clean = bullet.lstrip("-* ").strip()
                if clean:
                    lines.append(f"- {clean}")
            slide = slide_map.get(idx)
            if slide and slide.teaching_notes.strip():
                key_line = next(
                    (ln for ln in slide.teaching_notes.splitlines() if ln.startswith("Key message:")),
                    "",
                )
                if key_line:
                    lines.append(f"  - _{key_line}_")
            lines.append("")

    if project.diagrams:
        lines.append("## Visual Diagrams")
        lines.append("")
        for d in project.diagrams:
            lines.append(f"### {d.title} (Slide {d.slide_index + 1})")
            if d.caption:
                lines.append(f"_{d.caption}_")
            lines.append("")
            if d.format == "mermaid":
                lines.append("```mermaid")
                lines.append(d.source.strip())
                lines.append("```")
            else:
                lines.append(f"_(Embedded SVG diagram saved in session; {len(d.source)} bytes)_")
            lines.append("")

    if project.notes_markdown.strip():
        lines.append("## Study Notes & Takeaways")
        lines.append("")
        lines.append(project.notes_markdown.strip())
        lines.append("")

    if project.citations:
        lines.append("## Fact-Checks & Citations")
        lines.append("")
        for c in project.citations:
            lines.append(f"- **Slide {c.slide_index + 1} [{c.verdict}]:** {c.claim}")
            if c.note:
                lines.append(f"  - {c.note}")
            for src in c.sources:
                lines.append(f"  - [{src.title}]({src.url})")
        lines.append("")

    if project.open_misconceptions:
        lines.append("## Open Misconceptions")
        lines.append("")
        for m in project.open_misconceptions:
            where = f" (slide {m.logged_at_slide + 1})" if m.logged_at_slide is not None else ""
            lines.append(f"- **{m.concept}{where}:** {m.description}")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def sync_local_notes(project: ProjectState, storage: StorageBackend, slides: Sequence[Slide] = ()) -> str:
    """Render and persist an up-to-date local Markdown copy inside gitignored StorageBackend."""
    md = render_notes_markdown(project, slides)
    storage.save_bytes(notes_key(project.user_id, project.project_id), md.encode("utf-8"))
    return md
