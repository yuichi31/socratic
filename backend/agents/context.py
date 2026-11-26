"""What the model sees on each call: system prompt and current-turn message.

* ``system_prompt``: BASE rules + one compact directive + a short context
  block (slide, chapter, earlier sessions, open misconceptions, whiteboard
  summary, background-job updates).
* ``user_message``: the student's words plus image bytes for this turn only.
* ``update_whiteboard``: the whiteboard persistence rule. Attach when the
  sketch changed, or always while in WHITEBOARD_CRITIQUE.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Optional

from backend.agents.directives import BASE, DIRECTIVES
from backend.llm.schemas import CanonicalMessage, ImagePart, TextPart
from backend.state.models import ProjectState, SessionState, TutorMode

MAX_CONTEXT_MISCONCEPTIONS = 5
MAX_SLIDE_TEXT_CHARS = 1200


def whiteboard_hash(png: bytes) -> str:
    return "sha256:" + hashlib.sha256(png).hexdigest()


def update_whiteboard(session: SessionState, png: Optional[bytes], summary: Optional[str]) -> bool:
    """Record the latest sketch on the session; return True if it should be attached."""
    if summary:
        session.last_whiteboard_summary = summary
    if png is None:
        return False
    digest = whiteboard_hash(png)
    changed = digest != session.last_whiteboard_hash
    session.last_whiteboard_hash = digest
    return changed or session.mode == TutorMode.WHITEBOARD_CRITIQUE


def user_message(
    turn_id: str,
    session: SessionState,
    user_text: str,
    slide_png: Optional[bytes],
    whiteboard_png: Optional[bytes],
) -> CanonicalMessage:
    parts: list = [TextPart(text=user_text)]
    if slide_png:
        parts.append(ImagePart(data=slide_png, label=f"slide {session.current_slide_index + 1}"))
    if whiteboard_png:
        parts.append(ImagePart(data=whiteboard_png, label="student whiteboard"))
    return CanonicalMessage(role="user", parts=parts, turn_id=turn_id)


@dataclass
class TurnContext:
    """Everything one turn needs to build system prompts."""

    project: ProjectState
    session: SessionState
    delivered_events: list[str]  # pending events snapshotted at turn start
    slide_text: Optional[str] = None

    def system_prompt(self, directive: str) -> str:
        lines = "\n".join(f"- {line}" for line in self._context_lines())
        return f"{BASE}\n\n{DIRECTIVES[directive]}\n\nContext:\n{lines}"

    def _context_lines(self) -> list[str]:
        p, s = self.project, self.session
        slide = f"Current slide: {s.current_slide_index + 1}"
        if p.total_slides:
            slide += f" of {p.total_slides}"
        lines = [
            f"Deck: {p.title or p.project_id}.",
            f"{slide} (slide_index {s.current_slide_index} in tool calls).",
        ]
        chapter = p.chapter(s.active_chapter_id) if s.active_chapter_id else p.chapter_for_slide(s.current_slide_index)
        if chapter:
            lines.append(f"Chapter: {chapter.title} (target depth: {chapter.depth}).")
        if self.slide_text:
            lines.append(f"Slide text: {self.slide_text.strip()[:MAX_SLIDE_TEXT_CHARS]}")
        if p.rolling_summary:
            lines.append(f"Earlier sessions: {p.rolling_summary}")
        if p.open_misconceptions:
            recent = p.open_misconceptions[-MAX_CONTEXT_MISCONCEPTIONS:]
            lines.append("Open misconceptions: " + "; ".join(f"{m.concept}: {m.description}" for m in recent))
        if s.last_whiteboard_summary:
            lines.append(f"Student's last whiteboard sketch: {s.last_whiteboard_summary}")
        if self.delivered_events:
            lines.append("Background updates: " + " ".join(self.delivered_events))
        return lines
