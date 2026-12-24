"""What the model sees on each call: system prompt and current-turn message.

* ``system_prompt``: BASE rules + one compact directive + a short context
  block (slide, chapter, earlier sessions, open misconceptions, whiteboard
  summary, background-job updates).
  The student's teaching preferences (``style.py``) sit between the directive and the context.
* ``user_message``: the student's words plus image bytes for this turn only.
* ``update_whiteboard``: the whiteboard persistence rule. Attach when the
  sketch changed, or always while in WHITEBOARD_CRITIQUE.
* ``debrief_lines``: in ASSIGNMENT_DEBRIEF, the student's exact graded mistakes.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Optional

from backend.agents.directives import BASE, directive_text
from backend.agents.pointing import without_places
from backend.agents.style import style_lines
from backend.curriculum.models import Answer, Assignment, AssignmentItem
from backend.llm.schemas import CanonicalMessage, ImagePart, TextPart
from backend.state.models import ExtraSlide, ProjectState, SessionState, SlideKnob, TutorMode

MAX_CONTEXT_MISCONCEPTIONS = 5
MAX_SLIDE_TEXT_CHARS = 1200
MAX_DEBRIEF_FIELD_CHARS = 300  # per question / answer / feedback in the debrief block
MAX_TEACHING_NOTES_CHARS = 1500
MAX_BASELINE_CHARS = 700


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
    prev_slide_summary: Optional[str] = None
    next_slide_summary: Optional[str] = None
    deck_outline: Optional[str] = None
    covered_slides: list[int] = field(default_factory=list)
    teaching_notes: Optional[str] = None  # generated decks: the professor's private notes for this slide
    moved: Optional[SlideKnob] = None  # a value of the figure just moved because the student asked to see it
    elsewhere: list[str] = field(default_factory=list)  # what the student's other topics say about this chapter
    on_screen_extra: Optional[ExtraSlide] = None  # the extra slide the student has open instead of the deck slide

    def system_prompt(self, directive: str, misconception_logged: bool = False) -> str:
        lines = "\n".join(f"- {line}" for line in self._context_lines())
        style = "".join(f"\n- {line}" for line in style_lines(self.session.style))
        if style:
            style = f"\n\nThis student's preferences:{style}"
        return f"{BASE}\n\n{directive_text(directive, misconception_logged)}{style}\n\nContext:\n{lines}"

    @staticmethod
    def _on_screen_line(extra: ExtraSlide) -> str:
        line = f'On screen now: your extra slide "{extra.title}" (after slide {extra.after_index + 1}).'
        notes = " ".join(extra.teaching_notes.split())[:MAX_TEACHING_NOTES_CHARS]
        return f"{line} Teaching notes: {notes}" if notes else line

    def _context_lines(self) -> list[str]:
        p, s = self.project, self.session
        slide = f"Current slide: {s.current_slide_index + 1}"
        if p.total_slides:
            slide += f" of {p.total_slides}"
        lines = [
            f"Deck: {p.title or p.project_id}.",
            f"{slide} (slide_index {s.current_slide_index} in tool calls).",
        ]
        if self.on_screen_extra is not None:
            lines.append(self._on_screen_line(self.on_screen_extra))
        if p.syllabus:
            syl = "; ".join(
                f"{c.chapter_id} \"{c.title}\" (slides {c.slide_range[0] + 1}-{c.slide_range[1] + 1}, {c.mastery_status})"
                for c in p.syllabus
            )
            lines.append(f"Syllabus: {syl}.")
        lines += brief_lines(p)
        if self.deck_outline:
            lines.append(f"Full deck overview: {self.deck_outline}")
        chapter = p.chapter(s.active_chapter_id) if s.active_chapter_id else p.chapter_for_slide(s.current_slide_index)
        if chapter:
            lines.append(f"Chapter: {chapter.title} (chapter_id: {chapter.chapter_id}, target depth: {chapter.depth}).")
            if chapter.why:
                lines.append(f"Why this chapter matters: {chapter.why}")
            if chapter.objectives:
                lines.append("Chapter objectives: " + "; ".join(chapter.objectives))
            if chapter.prerequisites:
                lines.append("Chapter builds on: " + "; ".join(chapter.prerequisites))
            if chapter.misconceptions:
                lines.append("Misconceptions students typically bring here: " + "; ".join(chapter.misconceptions))
        if self.slide_text:
            lines.append(f"Slide text: {self.slide_text.strip()[:MAX_SLIDE_TEXT_CHARS]}")
        if self.teaching_notes and self.teaching_notes.strip():
            notes = " ".join(without_places(self.teaching_notes).split())[:MAX_TEACHING_NOTES_CHARS]
            lines.append(f"Your teaching notes for this slide (not visible to the student): {notes}")
        if self.moved:
            lines.append(f"The student asked to see this, so {self.moved.label or self.moved.id} on your slide has just moved to {self.moved.value:g}. "
                         "Don't move it again: say what changed in the figure and why.")
        elif s.slide_knobs:
            movable = "; ".join(f"`{k.id}` {k.label} ({k.min:g} to {k.max:g}, now {k.value:g})".replace("  ", " ") for k in s.slide_knobs)
            lines.append(f"The figure is live. The student can move: {movable}. You can too, with move_slide_value: show a "
                         "change instead of describing it, or ask the student to predict and then try it.")
        if self.prev_slide_summary:
            lines.append(f"Previous slide: {self.prev_slide_summary}")
        if self.next_slide_summary:
            lines.append(f"Next slide (do not spoil yet): {self.next_slide_summary}")
        if self.covered_slides:
            covered = ", ".join(str(i + 1) for i in sorted(set(self.covered_slides)))
            lines.append(f"Slides covered this session: {covered}.")
        baseline = " ".join(p.baseline.split())[:MAX_BASELINE_CHARS]
        if baseline:
            lines.append(f"What the student already knew at the start: {baseline}")
        if self.elsewhere:
            lines.append("From the student's other topics (use one, by name, when it makes this quicker to grasp; don't list them): "
                         + "; ".join(self.elsewhere))
        if p.rolling_summary:
            lines.append(f"Earlier sessions: {p.rolling_summary}")
        if p.open_misconceptions:
            recent = p.open_misconceptions[-MAX_CONTEXT_MISCONCEPTIONS:]
            lines.append("Open misconceptions: " + "; ".join(f"{m.concept}: {m.description}" for m in recent))
        if s.last_whiteboard_summary:
            lines.append(f"Student's last whiteboard sketch: {s.last_whiteboard_summary}")
        if self.delivered_events:
            lines.append("Background updates: " + " ".join(self.delivered_events))
        if s.mode == TutorMode.ASSIGNMENT_DEBRIEF and s.debrief_assignment_id:
            assignment = p.assignment(s.debrief_assignment_id)
            if assignment and assignment.status == "graded":
                lines += debrief_lines(assignment)
        return lines


def brief_lines(project: ProjectState) -> list[str]:
    """Why the course matters, what it assumes, and what the student should be able to do."""
    b = project.brief
    if b is None:
        return []
    lines: list[str] = []
    if b.why:
        lines.append(f"Why this course matters: {b.why}")
    if b.big_idea:
        lines.append(f"Big idea: {b.big_idea}")
    if b.prerequisites:
        lines.append("Assumed knowledge (check before building on it): " + "; ".join(
            f"{q.concept} (check: {q.check_question})" if q.check_question else q.concept for q in b.prerequisites
        ))
    if b.objectives:
        lines.append("By the end the student can: " + "; ".join(b.objectives))
    return lines


def _clip(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= MAX_DEBRIEF_FIELD_CHARS else text[: MAX_DEBRIEF_FIELD_CHARS - 1] + "…"


def answer_summary(item: AssignmentItem, answer: Answer) -> str:
    if item.kind == "fill_blank":
        return "; ".join(f"blank {n}: {answer.blanks.get(b.id, '') or '(empty)'}" for n, b in enumerate(item.blanks, 1))
    if item.kind == "mcq":
        if answer.choice is None or not (0 <= answer.choice < len(item.options)):
            return "(no option chosen)"
        return f"{chr(ord('A') + answer.choice)}: {item.options[answer.choice]}"
    if item.kind == "whiteboard":
        return "(a sketch)" if answer.image_key else "(no sketch)"
    if item.kind == "teach_back":
        return f"said: {answer.transcript or '(nothing)'}"
    return answer.text or "(empty)"


def debrief_lines(assignment: Assignment) -> list[str]:
    """The student's exact mistakes, for the ASSIGNMENT_DEBRIEF directive."""
    score = round((assignment.score or 0) * 100)
    mistakes = assignment.mistakes
    lines = [f"Graded: \"{assignment.title}\", score {score}%. {len(mistakes)} item(s) to debrief, most important first:"]
    for n, (item, answer, grade) in enumerate(sorted(mistakes, key=lambda m: m[2].score), start=1):
        lines.append(
            f"Mistake {n} ({grade.verdict}): Q: {_clip(item.prompt)} | Student: {_clip(answer_summary(item, answer))} "
            f"| Grader: {_clip(grade.feedback)}"
        )
    if not mistakes:
        lines.append("Everything was correct: congratulate briefly and suggest the next step.")
    return lines
