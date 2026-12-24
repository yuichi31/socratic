"""Export generated decks (vector SVG/HTML, PDF) and sync offline Markdown notes.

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


def render_standalone_deck_html(
    project: ProjectState,
    slides: Sequence[Slide],
    fragments: Sequence[Optional[str]],
    png_loader: Optional[Callable[[Slide], bytes]] = None,
) -> str:
    """Build a self-contained offline HTML presentation preserving inline SVG & MathML vectors."""
    title = project.title or project.project_id
    footer_base = _clip_footer_title(title)
    total = len(slides)

    slide_cards: list[str] = []
    notes_payload: list[dict[str, object]] = []
    for idx, slide in enumerate(slides):
        chapter = project.chapter_for_slide(slide.index)
        chapter_title = chapter.title if chapter else ""
        footer_left = html_lib.escape(footer_base + (f"  ·  {chapter_title}" if chapter_title else ""))
        frag = fragments[idx] if idx < len(fragments) else None
        if frag:
            body_html = sanitize_fragment(frag)
        elif png_loader is not None:
            b64 = base64.b64encode(png_loader(slide)).decode("ascii")
            body_html = (
                f'<img src="data:image/png;base64,{b64}" '
                f'alt="Slide {slide.index + 1}" style="width:1600px;height:856px;object-fit:contain;display:block;" />'
            )
        else:
            escaped_txt = html_lib.escape(slide.text or f"Slide {slide.index + 1}")
            body_html = (
                '<div style="width:1600px;height:856px;padding:64px;display:flex;align-items:center;">'
                f'<p style="font-size:28px;white-space:pre-wrap;">{escaped_txt}</p></div>'
            )

        active_cls = " active" if idx == 0 else ""
        slide_cards.append(
            f'<section class="deck-item{active_cls}" data-index="{idx}">'
            f'<div class="slide-scale-wrap">'
            f'<div class="slide-frame"><div class="slide">{body_html}</div>'
            f'<div class="slide-footer"><span>{footer_left}</span><span>{idx + 1} / {total}</span></div>'
            f"</div></div></section>"
        )
        notes_payload.append({
            "slide": idx + 1,
            "chapter": chapter_title,
            "user_notes": project.slide_notes.get(str(slide.index), []),
            "teaching_notes": slide.teaching_notes or "",
        })

    brief_html = ""
    if project.brief and (project.brief.why or project.brief.objectives):
        bits = []
        if project.brief.why:
            bits.append(f"<p><strong>Why this matters:</strong> {html_lib.escape(project.brief.why)}</p>")
        if project.brief.objectives:
            objs = "".join(f"<li>{html_lib.escape(o)}</li>" for o in project.brief.objectives)
            bits.append(f"<p><strong>Objectives:</strong></p><ul>{objs}</ul>")
        brief_html = "".join(bits)

    notes_json = json.dumps(notes_payload).replace("</", "<\\/")
    esc_title = html_lib.escape(title)

    extra_css = f"""
body.deck-viewer {{
  margin: 0;
  background: #1c1f24;
  color: #f3f1ec;
  font-family: var(--sans);
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}}
.deck-toolbar {{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 20px;
  background: #14171a;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 14px;
  flex-wrap: wrap;
}}
.deck-title {{ font-weight: 700; font-size: 15px; }}
.deck-controls {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
.deck-btn {{
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: #f3f1ec;
  border-radius: 8px;
  padding: 6px 12px;
  font: inherit;
  cursor: pointer;
}}
.deck-btn:hover:not(:disabled) {{ background: rgba(255, 255, 255, 0.16); }}
.deck-btn:disabled {{ opacity: 0.4; cursor: default; }}
.deck-btn.primary {{ background: #ffe45c; border-color: #ffe45c; color: #15181e; font-weight: 600; }}
.deck-main {{
  flex: 1;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  gap: 20px;
  padding: 20px;
}}
.deck-stage {{
  flex: 1;
  display: flex;
  justify-content: center;
  min-width: 0;
}}
.deck-item {{ display: none; }}
.deck-item.active {{ display: block; }}
.slide-scale-wrap {{
  width: {SLIDE_W}px;
  height: {SLIDE_H}px;
  transform-origin: top left;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  border-radius: 6px;
  overflow: hidden;
}}
.notes-drawer {{
  width: 340px;
  max-height: calc(100vh - 96px);
  overflow-y: auto;
  background: #23272e;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  padding: 16px;
  font-size: 14px;
  line-height: 1.5;
}}
.notes-drawer.hidden {{ display: none; }}
.notes-drawer h2 {{ margin: 0 0 10px; font-size: 15px; color: #a7b6ff; }}
.notes-drawer h3 {{ margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #a8b0b8; }}
.notes-drawer ul {{ margin: 4px 0 0; padding-left: 18px; }}
.notes-drawer pre {{ white-space: pre-wrap; font-family: inherit; margin: 4px 0 0; color: #d8dee4; }}
.deck-brief-box {{ margin-top: 16px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.12); font-size: 13px; color: #c9cfd6; }}
@media print {{
  @page {{ size: {SLIDE_W}px {SLIDE_H}px; margin: 0; }}
  body.deck-viewer {{ background: #ffffff !important; display: block !important; }}
  .deck-toolbar, .notes-drawer {{ display: none !important; }}
  .deck-main {{ display: block !important; padding: 0 !important; }}
  .deck-stage {{ display: block !important; }}
  .deck-item {{ display: block !important; break-after: page; page-break-after: always; }}
  .deck-item:last-child {{ break-after: auto; page-break-after: auto; }}
  .slide-scale-wrap {{ transform: none !important; width: {SLIDE_W}px !important; height: {SLIDE_H}px !important; box-shadow: none !important; border-radius: 0 !important; }}
}}
"""

    script = f"""
(function() {{
  var items = Array.prototype.slice.call(document.querySelectorAll('.deck-item'));
  var notesData = {notes_json};
  var counter = document.getElementById('deck-counter');
  var prevBtn = document.getElementById('btn-prev');
  var nextBtn = document.getElementById('btn-next');
  var notesBtn = document.getElementById('btn-notes');
  var printBtn = document.getElementById('btn-print');
  var drawer = document.getElementById('notes-drawer');
  var noteBody = document.getElementById('slide-notes-body');
  var stage = document.getElementById('deck-stage');
  var current = 0;

  function applyScale() {{
    if (!items.length || !stage) return;
    var active = items[current];
    var wrap = active.querySelector('.slide-scale-wrap');
    if (!wrap) return;
    var availW = Math.max(320, stage.clientWidth - 8);
    var availH = Math.max(240, window.innerHeight - 104);
    var scale = Math.min(1, availW / {SLIDE_W}, availH / {SLIDE_H});
    wrap.style.transform = 'scale(' + scale + ')';
    active.style.width = Math.round({SLIDE_W} * scale) + 'px';
    active.style.height = Math.round({SLIDE_H} * scale) + 'px';
  }}

  function esc(s) {{
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }}

  function renderNotes() {{
    if (!noteBody) return;
    var d = notesData[current] || {{}};
    var parts = ['<h2>Slide ' + (current + 1) + (d.chapter ? ' · ' + esc(d.chapter) : '') + '</h2>'];
    if (d.user_notes && d.user_notes.length) {{
      parts.push('<h3>Your notes</h3><ul>' + d.user_notes.map(function(b) {{ return '<li>' + esc(b) + '</li>'; }}).join('') + '</ul>');
    }}
    if (d.teaching_notes) {{
      parts.push('<h3>Professor talk track</h3><pre>' + esc(d.teaching_notes) + '</pre>');
    }}
    if ((!d.user_notes || !d.user_notes.length) && !d.teaching_notes) {{
      parts.push('<p style="color:#9aa3ad;">No notes recorded for this slide.</p>');
    }}
    noteBody.innerHTML = parts.join('');
  }}

  function go(idx) {{
    if (!items.length) return;
    current = Math.max(0, Math.min(items.length - 1, idx));
    items.forEach(function(el, i) {{ el.classList.toggle('active', i === current); }});
    if (counter) counter.textContent = (current + 1) + ' / ' + items.length;
    if (prevBtn) prevBtn.disabled = current <= 0;
    if (nextBtn) nextBtn.disabled = current >= items.length - 1;
    renderNotes();
    applyScale();
  }}

  if (prevBtn) prevBtn.addEventListener('click', function() {{ go(current - 1); }});
  if (nextBtn) nextBtn.addEventListener('click', function() {{ go(current + 1); }});
  if (notesBtn && drawer) {{
    notesBtn.addEventListener('click', function() {{
      drawer.classList.toggle('hidden');
      setTimeout(applyScale, 10);
    }});
  }}
  if (printBtn) printBtn.addEventListener('click', function() {{ window.print(); }});

  document.addEventListener('keydown', function(e) {{
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {{ e.preventDefault(); go(current + 1); }}
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {{ e.preventDefault(); go(current - 1); }}
    else if ((e.key === 'n' || e.key === 'N') && notesBtn) {{ notesBtn.click(); }}
  }});

  window.addEventListener('resize', applyScale);
  go(0);
}})();
"""

    brief_box = f"<div class='deck-brief-box'><h3>Course brief</h3>{brief_html}</div>" if brief_html else ""
    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>{esc_title} — Socratic Slides</title>"
        f"<style>{styles_for([f for f in fragments if f])}\n{extra_css}</style></head>"
        "<body class='deck-viewer'>"
        "<header class='deck-toolbar'>"
        f"<span class='deck-title'>{esc_title}</span>"
        "<div class='deck-controls'>"
        "<button type='button' id='btn-prev' class='deck-btn'>← Prev</button>"
        f"<span id='deck-counter'>1 / {total}</span>"
        "<button type='button' id='btn-next' class='deck-btn'>Next →</button>"
        "<button type='button' id='btn-notes' class='deck-btn'>Notes (N)</button>"
        "<button type='button' id='btn-print' class='deck-btn primary'>Print / Save Vector PDF</button>"
        "</div></header>"
        "<main class='deck-main'>"
        f"<div id='deck-stage' class='deck-stage'>{''.join(slide_cards)}</div>"
        "<aside id='notes-drawer' class='notes-drawer hidden'>"
        "<div id='slide-notes-body'></div>"
        f"{brief_box}"
        "</aside></main>"
        f"<script>{script}</script>"
        "</body></html>"
    )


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
