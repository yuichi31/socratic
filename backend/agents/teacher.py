"""Teacher Agent turn runner.

One call to ``run_turn`` = one conversational turn.

* In SOCRATIC_PROBE the turn has two phases. Step 1 forces
  ``record_turn_assessment``; the anti-loop state machine updates
  ``probe_attempts`` / ``mode`` and picks the next directive. The reply is then
  written under that directive, so a circuit-breaker trip changes the reply in
  the same turn, not the next one. ``record_turn_assessment`` is removed from
  the reply phase's tools so an answer is never counted twice.
* In every other mode the reply phase runs directly.
* The reply phase runs with ``tool_choice="auto"``. If the model calls tools,
  they are executed and the model is called again (at most MAX_REPLY_STEPS
  calls), so it can keep talking after dispatching an async job.

Context hygiene: only the current turn carries image bytes (current slide,
plus the whiteboard when its hash changed or the mode is WHITEBOARD_CRITIQUE);
history is trimmed to whole turns by ``trim_and_sanitize_turns``.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from dataclasses import dataclass, field
from typing import Optional

from backend.agents.directives import BASE, DIRECTIVES
from backend.agents.tools import ASSESS, ToolExecutor, parse_args, tool_definitions
from backend.jobs.registry import JobRegistry
from backend.llm.history import strip_images, trim_and_sanitize_turns
from backend.llm.router import ModelRouter
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ImagePart,
    TextPart,
    ToolChoice,
    ToolResultPart,
)
from backend.state.manager import StateManager
from backend.state.models import MAX_RECENT_TURNS, Assessment, ProjectState, SessionState, TutorMode

MAX_REPLY_STEPS = 4
BREAKER_THRESHOLD = 2
MAX_CONTEXT_MISCONCEPTIONS = 5


@dataclass(frozen=True)
class Transition:
    assessment: Assessment
    directive: str
    tripped: bool
    attempt: int  # probe attempt number this answer counted as (0 when correct)


def apply_assessment(session: SessionState, assessment: Assessment) -> Transition:
    """Anti-loop state machine. Pure apart from mutating ``session``."""
    if assessment == "correct":
        session.probe_attempts = 0
        return Transition(assessment, "CONFIRM", tripped=False, attempt=0)
    session.probe_attempts += 1
    attempt = session.probe_attempts
    if attempt >= BREAKER_THRESHOLD:
        session.mode = TutorMode.EXPLAIN
        session.probe_attempts = 0
        return Transition(assessment, "EXPLAIN_DIRECT", tripped=True, attempt=attempt)
    return Transition(assessment, "PROBE_NARROW", tripped=False, attempt=attempt)


_SENTENCE = re.compile(r"[^.!?]*[.!?]+[\"')\]]*|[^.!?]+$")


def asks_question(text: str, last_sentences: int = 2) -> bool:
    """True if one of the last sentences is a question.

    Looks at more than the final sentence because spoken replies often trail
    off after the question ("What do you predict? Take your time.").
    """
    sentences = [m.group(0).strip() for m in _SENTENCE.finditer(text.strip()) if m.group(0).strip()]
    return any("?" in s for s in sentences[-last_sentences:])


def next_mode_after_reply(
    mode: TutorMode, reply_text: str, tripped: bool, directive: Optional[str] = None
) -> TutorMode:
    """EXPLAIN <-> SOCRATIC_PROBE flips on whether the tutor just asked a question.

    * A tripped breaker always lands in EXPLAIN.
    * After PROBE_NARROW the probe continues whatever the wording, so a reply that
      trails off after its question can't silently reset the anti-loop counter.
    * CALIBRATE, WHITEBOARD_CRITIQUE and ASSIGNMENT_DEBRIEF are entered and left
      by the app (UI events), never by this rule.
    """
    if tripped:
        return TutorMode.EXPLAIN
    if directive == "PROBE_NARROW":
        return TutorMode.SOCRATIC_PROBE
    if mode in (TutorMode.EXPLAIN, TutorMode.SOCRATIC_PROBE):
        return TutorMode.SOCRATIC_PROBE if asks_question(reply_text) else TutorMode.EXPLAIN
    return mode


def whiteboard_hash(png: bytes) -> str:
    return "sha256:" + hashlib.sha256(png).hexdigest()


@dataclass
class TeacherTurnResult:
    turn_id: str
    reply_text: str
    directive: str
    assessment: Optional[Assessment] = None
    tripped: bool = False
    whiteboard_attached: bool = False
    tool_calls: list[str] = field(default_factory=list)
    model_calls: int = 0


class TeacherAgent:
    def __init__(
        self,
        router: ModelRouter,
        jobs: JobRegistry,
        *,
        state_manager: Optional[StateManager] = None,
        role: str = "teacher_fast",
    ) -> None:
        self.router = router
        self.jobs = jobs
        self.state_manager = state_manager
        self.role = role
        self.tools = ToolExecutor(jobs, state_manager)

    # public

    def run_turn(
        self,
        project_state: ProjectState,
        session_state: SessionState,
        user_text: str,
        slide_png: bytes,
        whiteboard_png: Optional[bytes] = None,
        whiteboard_summary: Optional[str] = None,
        *,
        slide_text: Optional[str] = None,
    ) -> TeacherTurnResult:
        project, session = project_state, session_state
        turn_id = f"turn_{uuid.uuid4().hex[:10]}"
        session.active_turn_id = turn_id
        delivered_events = list(session.pending_events)

        attach_wb = self._update_whiteboard(session, whiteboard_png, whiteboard_summary)
        turn = [self._user_message(turn_id, session, user_text, slide_png, whiteboard_png if attach_wb else None)]
        result = TeacherTurnResult(turn_id=turn_id, reply_text="", directive=session.mode.value,
                                   whiteboard_attached=attach_wb)
        context = _Context(project, session, delivered_events, slide_text)

        # Step 1 (SOCRATIC_PROBE only): assessment before any reply is written.
        transition: Optional[Transition] = None
        if session.mode == TutorMode.SOCRATIC_PROBE:
            transition = self._assessment_step(turn, context, result)
            if transition is not None:
                result.directive = transition.directive
                result.assessment = transition.assessment
                result.tripped = transition.tripped

        # Reply phase.
        reply_tools = tool_definitions(exclude=frozenset({ASSESS}))
        reply_parts: list[str] = []
        for _ in range(MAX_REPLY_STEPS):
            response = self._call(turn, context, result.directive, reply_tools, "auto", result)
            message = response.message.model_copy(update={"turn_id": turn_id})
            turn.append(message)
            if message.text:
                reply_parts.append(message.text)
            if not message.tool_calls:
                break
            results = []
            for call in message.tool_calls:
                result.tool_calls.append(call.name)
                outcome = (
                    {"status": "error", "error": "assessment already recorded this turn"}
                    if call.name == ASSESS
                    else self.tools.execute(call, project, session)
                )
                results.append(ToolResultPart(call_id=call.id, name=call.name, result=outcome))
            turn.append(CanonicalMessage(role="tool", parts=results, turn_id=turn_id))

        result.reply_text = " ".join(p.strip() for p in reply_parts if p.strip())
        new_mode = next_mode_after_reply(session.mode, result.reply_text, result.tripped, result.directive)
        if new_mode != TutorMode.SOCRATIC_PROBE:
            session.probe_attempts = 0
        session.mode = new_mode

        # Stored history never keeps image bytes; the next turn attaches fresh ones.
        session.recent_turns = [
            strip_images(m) for m in trim_and_sanitize_turns(session.recent_turns + turn, MAX_RECENT_TURNS)
        ]
        for event in delivered_events:
            if event in session.pending_events:
                session.pending_events.remove(event)
        return result

    # steps

    def _assessment_step(
        self, turn: list[CanonicalMessage], context: "_Context", result: TeacherTurnResult
    ) -> Optional[Transition]:
        response = self._call(
            turn, context, "SOCRATIC_PROBE", tool_definitions(), ForcedTool(name=ASSESS), result
        )
        message = response.message.model_copy(update={"turn_id": result.turn_id})
        # Any text in this step was written before the assessment existed: keep it in
        # history (it may carry a signature) but never speak it.
        turn.append(message)
        transition: Optional[Transition] = None
        results = []
        for call in message.tool_calls:
            result.tool_calls.append(call.name)
            if call.name == ASSESS and transition is None:
                try:
                    args = parse_args(call)
                except Exception as exc:  # malformed arguments: report back, treat as no assessment
                    outcome = {"status": "error", "error": str(exc)}
                else:
                    transition = apply_assessment(context.session, args.assessment)
                    outcome = {
                        "status": "recorded",
                        "assessment": transition.assessment,
                        "probe_attempt": transition.attempt,
                        "circuit_breaker": transition.tripped,
                        "next_instruction": DIRECTIVES[transition.directive],
                    }
            else:
                outcome = self.tools.execute(call, context.project, context.session)
            results.append(ToolResultPart(call_id=call.id, name=call.name, result=outcome))
        if results:
            turn.append(CanonicalMessage(role="tool", parts=results, turn_id=result.turn_id))
        return transition

    def _call(
        self,
        turn: list[CanonicalMessage],
        context: "_Context",
        directive: str,
        tools,
        tool_choice: ToolChoice,
        result: TeacherTurnResult,
    ):
        result.model_calls += 1
        history = trim_and_sanitize_turns(context.session.recent_turns + turn, MAX_RECENT_TURNS)
        return self.router.generate(
            self.role,  # type: ignore[arg-type]
            history,
            system=context.system_prompt(directive),
            tools=tools,
            tool_choice=tool_choice,
        )

    # helpers

    @staticmethod
    def _update_whiteboard(
        session: SessionState, png: Optional[bytes], summary: Optional[str]
    ) -> bool:
        if summary:
            session.last_whiteboard_summary = summary
        if png is None:
            return False
        digest = whiteboard_hash(png)
        changed = digest != session.last_whiteboard_hash
        session.last_whiteboard_hash = digest
        return changed or session.mode == TutorMode.WHITEBOARD_CRITIQUE

    @staticmethod
    def _user_message(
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
class _Context:
    project: ProjectState
    session: SessionState
    delivered_events: list[str]
    slide_text: Optional[str]

    def system_prompt(self, directive: str) -> str:
        p, s = self.project, self.session
        lines = [f"Deck: {p.title or p.project_id}."]
        slide = f"Current slide: {s.current_slide_index + 1}"
        if p.total_slides:
            slide += f" of {p.total_slides}"
        lines.append(f"{slide} (slide_index {s.current_slide_index} in tool calls).")
        chapter = p.chapter(s.active_chapter_id) if s.active_chapter_id else p.chapter_for_slide(s.current_slide_index)
        if chapter:
            lines.append(f"Chapter: {chapter.title} (target depth: {chapter.depth}).")
        if self.slide_text:
            lines.append(f"Slide text: {self.slide_text.strip()[:1200]}")
        if p.rolling_summary:
            lines.append(f"Earlier sessions: {p.rolling_summary}")
        if p.open_misconceptions:
            items = "; ".join(f"{m.concept}: {m.description}" for m in p.open_misconceptions[-MAX_CONTEXT_MISCONCEPTIONS:])
            lines.append(f"Open misconceptions: {items}")
        if s.last_whiteboard_summary:
            lines.append(f"Student's last whiteboard sketch: {s.last_whiteboard_summary}")
        if self.delivered_events:
            lines.append("Background updates: " + " ".join(self.delivered_events))
        return f"{BASE}\n\n{DIRECTIVES[directive]}\n\nContext:\n" + "\n".join(f"- {l}" for l in lines)


def run_teacher_turn(
    project_state: ProjectState,
    session_state: SessionState,
    user_text: str,
    slide_png: bytes,
    whiteboard_png: Optional[bytes] = None,
    whiteboard_summary: Optional[str] = None,
    *,
    router: ModelRouter,
    jobs: JobRegistry,
    state_manager: Optional[StateManager] = None,
    slide_text: Optional[str] = None,
) -> TeacherTurnResult:
    """Functional wrapper around TeacherAgent.run_turn."""
    agent = TeacherAgent(router, jobs, state_manager=state_manager)
    return agent.run_turn(
        project_state, session_state, user_text, slide_png, whiteboard_png, whiteboard_summary,
        slide_text=slide_text,
    )
