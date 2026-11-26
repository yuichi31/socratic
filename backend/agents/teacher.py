"""Teacher Agent: runs one conversational turn.

A turn has up to two phases:

1. **Assessment** (SOCRATIC_PROBE only). The model is forced to call
   ``record_turn_assessment``. The policy (``policy.apply_assessment``)
   updates ``probe_attempts`` / ``mode`` and picks the directive for the reply.
   Because this happens *before* the reply is written, a circuit-breaker trip
   changes the reply in the same turn, not the next one.
2. **Reply**. ``tool_choice="auto"``, with ``record_turn_assessment`` removed so
   an answer is never counted twice. If the model calls tools, they run and the
   model is called again (at most MAX_REPLY_STEPS calls), so it can keep
   talking after dispatching an async job.

Where the rest lives:
  policy.py      anti-loop breaker and mode switching (pure rules)
  context.py     system prompt, current-turn message, whiteboard rule
  directives.py  the per-mode directive texts
  tools.py       tool schemas and execution (sync state tools vs async jobs)
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Optional, Sequence

from backend.agents.context import TurnContext, update_whiteboard, user_message
from backend.agents.directives import DIRECTIVES
from backend.agents.policy import Transition, apply_assessment, next_mode_after_reply
from backend.agents.tools import ASSESS, ToolExecutor, parse_args, tool_definitions
from backend.jobs.registry import JobRegistry
from backend.llm.history import strip_images, trim_and_sanitize_turns
from backend.llm.router import ModelRouter
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ModelResponse,
    ToolCallPart,
    ToolChoice,
    ToolDefinition,
    ToolResultPart,
)
from backend.state.manager import StateManager
from backend.state.models import MAX_RECENT_TURNS, Assessment, ProjectState, SessionState, TutorMode

MAX_REPLY_STEPS = 4


@dataclass
class TeacherTurnResult:
    turn_id: str
    reply_text: str  # what gets spoken
    directive: str  # directive key the reply was written under
    assessment: Optional[Assessment] = None
    tripped: bool = False
    whiteboard_attached: bool = False
    tool_calls: list[str] = field(default_factory=list)
    model_calls: int = 0


@dataclass
class _Turn:
    """Mutable state of the turn in progress."""

    ctx: TurnContext
    result: TeacherTurnResult
    messages: list[CanonicalMessage]

    @property
    def turn_id(self) -> str:
        return self.result.turn_id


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
        self.role = role
        self.tools = ToolExecutor(jobs, state_manager)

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
        session = session_state
        turn_id = f"turn_{uuid.uuid4().hex[:10]}"
        session.active_turn_id = turn_id

        attach_wb = update_whiteboard(session, whiteboard_png, whiteboard_summary)
        first = user_message(turn_id, session, user_text, slide_png, whiteboard_png if attach_wb else None)
        turn = _Turn(
            ctx=TurnContext(project_state, session, list(session.pending_events), slide_text),
            result=TeacherTurnResult(turn_id, "", session.mode.value, whiteboard_attached=attach_wb),
            messages=[first],
        )

        if session.mode == TutorMode.SOCRATIC_PROBE:
            self._assessment_phase(turn)
        self._reply_phase(turn)
        self._finish(turn)
        return turn.result

    # phases

    def _assessment_phase(self, turn: _Turn) -> None:
        message = self._step(turn, "SOCRATIC_PROBE", tool_definitions(), ForcedTool(name=ASSESS))
        # Text written here predates the assessment: kept in history (it may carry a
        # thought signature) but never spoken.
        transition: Optional[Transition] = None

        def handle(call: ToolCallPart) -> dict:
            nonlocal transition
            if call.name != ASSESS or transition is not None:
                return self.tools.execute(call, turn.ctx.project, turn.ctx.session)
            try:
                args = parse_args(call)
            except Exception as exc:  # malformed arguments: report back, carry on unassessed
                return {"status": "error", "error": str(exc)}
            transition = apply_assessment(turn.ctx.session, args.assessment)
            return {
                "status": "recorded",
                "assessment": transition.assessment,
                "probe_attempt": transition.attempt,
                "circuit_breaker": transition.tripped,
                "next_instruction": DIRECTIVES[transition.directive],
            }

        self._run_tool_calls(turn, message, handle)
        if transition is not None:
            turn.result.directive = transition.directive
            turn.result.assessment = transition.assessment
            turn.result.tripped = transition.tripped

    def _reply_phase(self, turn: _Turn) -> None:
        tools = tool_definitions(exclude=frozenset({ASSESS}))

        def handle(call: ToolCallPart) -> dict:
            if call.name == ASSESS:
                return {"status": "error", "error": "assessment already recorded this turn"}
            return self.tools.execute(call, turn.ctx.project, turn.ctx.session)

        spoken: list[str] = []
        for _ in range(MAX_REPLY_STEPS):
            message = self._step(turn, turn.result.directive, tools, "auto")
            if message.text.strip():
                spoken.append(message.text.strip())
            if not message.tool_calls:
                break
            self._run_tool_calls(turn, message, handle)
        turn.result.reply_text = " ".join(spoken)

    def _finish(self, turn: _Turn) -> None:
        session, result = turn.ctx.session, turn.result
        new_mode = next_mode_after_reply(session.mode, result.reply_text, result.tripped, result.directive)
        if new_mode != TutorMode.SOCRATIC_PROBE:
            session.probe_attempts = 0
        session.mode = new_mode
        # Stored history never keeps image bytes; the next turn attaches fresh ones.
        trimmed = trim_and_sanitize_turns(session.recent_turns + turn.messages, MAX_RECENT_TURNS)
        session.recent_turns = [strip_images(m) for m in trimmed]
        for event in turn.ctx.delivered_events:
            if event in session.pending_events:
                session.pending_events.remove(event)

    # building blocks

    def _step(
        self, turn: _Turn, directive: str, tools: Sequence[ToolDefinition], tool_choice: ToolChoice
    ) -> CanonicalMessage:
        """One model call; appends and returns the assistant message."""
        turn.result.model_calls += 1
        history = trim_and_sanitize_turns(turn.ctx.session.recent_turns + turn.messages, MAX_RECENT_TURNS)
        response: ModelResponse = self.router.generate(
            self.role,  # type: ignore[arg-type]
            history,
            system=turn.ctx.system_prompt(directive),
            tools=tools,
            tool_choice=tool_choice,
        )
        message = response.message.model_copy(update={"turn_id": turn.turn_id})
        turn.messages.append(message)
        return message

    @staticmethod
    def _run_tool_calls(turn: _Turn, message: CanonicalMessage, handle) -> None:
        """Run every tool call in ``message`` and append one tool-result message."""
        if not message.tool_calls:
            return
        results = []
        for call in message.tool_calls:
            turn.result.tool_calls.append(call.name)
            results.append(ToolResultPart(call_id=call.id, name=call.name, result=handle(call)))
        turn.messages.append(CanonicalMessage(role="tool", parts=results, turn_id=turn.turn_id))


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
    """Functional wrapper around ``TeacherAgent.run_turn``."""
    agent = TeacherAgent(router, jobs, state_manager=state_manager)
    return agent.run_turn(
        project_state, session_state, user_text, slide_png, whiteboard_png, whiteboard_summary,
        slide_text=slide_text,
    )
