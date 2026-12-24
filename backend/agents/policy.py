"""Tutoring policy: the rules that decide how the tutor behaves next.

Everything here is plain Python with no model calls, so it can be tested
exhaustively and changed in one place:

* ``apply_assessment``: the anti-loop circuit breaker. A wrong or "no idea"
  answer moves through PROBE_NARROW (attempt 1) to EXPLAIN_DIRECT (attempt 2,
  breaker trips, counter resets). A correct answer resets the counter.
* ``help_directive``: the student pressed "hint" or "just tell me". Asking for help is not a wrong answer, so
  neither one touches the breaker count.
* ``next_mode_after_reply``: switches between EXPLAIN and SOCRATIC_PROBE
  after each reply.

Directive keys returned here index ``backend.agents.directives.DIRECTIVES``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

from backend.state.models import Assessment, HelpKind, SessionState, TutorMode

BREAKER_THRESHOLD = 2  # misses in a row before the tutor stops quizzing and explains (default; see TutorStyle.patience)
MAX_HINTS = 3  # hints on one question before the next request gets the explanation


@dataclass(frozen=True)
class Transition:
    """What one assessment did to the session."""

    assessment: Assessment
    directive: str  # directive key for the reply that follows
    tripped: bool  # True when the circuit breaker fired on this answer
    attempt: int  # which probe attempt this answer counted as (0 when correct)


def apply_assessment(session: SessionState, assessment: Assessment) -> Transition:
    """Update ``session.probe_attempts`` / ``session.mode`` for one assessed answer."""
    if assessment == "correct":
        session.probe_attempts = 0
        return Transition(assessment, "CONFIRM", tripped=False, attempt=0)

    session.probe_attempts += 1
    attempt = session.probe_attempts
    if attempt >= (session.style.patience or BREAKER_THRESHOLD):
        session.mode = TutorMode.EXPLAIN
        session.probe_attempts = 0
        return Transition(assessment, "EXPLAIN_DIRECT", tripped=True, attempt=attempt)
    return Transition(assessment, "PROBE_NARROW", tripped=False, attempt=attempt)


def help_directive(session: SessionState, kind: HelpKind) -> str:
    """The directive key for a help request, updating ``hints_given``. Past MAX_HINTS a hint would repeat
    itself, so the tutor explains instead."""
    if kind == "hint" and session.hints_given < MAX_HINTS:
        session.hints_given += 1
        return "HINT"
    session.hints_given = 0
    session.probe_attempts = 0
    session.mode = TutorMode.EXPLAIN
    return "EXPLAIN_DIRECT"


_SENTENCE = re.compile(r"[^.!?]*[.!?]+[\"')\]]*|[^.!?]+$")


def asks_question(text: str, last_sentences: int = 2) -> bool:
    """True if one of the last ``last_sentences`` sentences is a question.

    Looks past the final sentence because spoken replies often trail off after
    the question ("What do you predict? Take your time.").
    """
    sentences = [m.group(0).strip() for m in _SENTENCE.finditer(text.strip()) if m.group(0).strip()]
    return any("?" in s for s in sentences[-last_sentences:])


def next_mode_after_reply(
    mode: TutorMode, reply_text: str, tripped: bool, directive: Optional[str] = None, calibrated: bool = False
) -> TutorMode:
    """Mode for the next turn, given the reply the tutor just gave.

    * A tripped breaker always lands in EXPLAIN.
    * After PROBE_NARROW or HINT the probe continues whatever the wording, so a reply
      that trails off after its question can't silently reset the counter.
    * EXPLAIN and SOCRATIC_PROBE flip on whether the tutor just asked a question.
    * CALIBRATE ends once ``set_calibration`` succeeded this turn.
    * WHITEBOARD_CRITIQUE and ASSIGNMENT_DEBRIEF are entered and left by the app
      (UI events), never by this rule.
    """
    if tripped:
        return TutorMode.EXPLAIN
    if mode == TutorMode.CALIBRATE and calibrated:
        return TutorMode.EXPLAIN
    if directive in ("PROBE_NARROW", "HINT"):
        return TutorMode.SOCRATIC_PROBE
    if mode in (TutorMode.EXPLAIN, TutorMode.SOCRATIC_PROBE):
        return TutorMode.SOCRATIC_PROBE if asks_question(reply_text) else TutorMode.EXPLAIN
    return mode
