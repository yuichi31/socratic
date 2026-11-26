"""Teacher Agent: runs one conversational turn, streaming the reply.

A turn has up to two phases:

1. **Assessment** (SOCRATIC_PROBE only). One non-streamed call that is forced
   to call ``record_turn_assessment``. The policy (``policy.apply_assessment``)
   updates ``probe_attempts`` / ``mode`` and picks the directive for the reply.
   Because this happens *before* the reply is written, a circuit-breaker trip
   changes the reply in the same turn, not the next one.
2. **Reply**. Streamed, ``tool_choice="auto"``, with ``record_turn_assessment``
   removed so an answer is never counted twice. Text is cut into sentences
   (``SentenceEvent``) as it arrives, so speech can start before the reply is
   finished. If the model calls tools, they run and the model is called again
   (at most MAX_REPLY_STEPS calls).

``stream_turn`` yields SentenceEvents, then one TurnDone. ``run_turn`` is the
same thing without streaming, for evals and tests.

Cancellation (barge-in): cancelling the task that consumes ``stream_turn``
still records the turn. Finished steps are kept as they are; the step in flight
keeps only the text generated so far, with no tool calls and no signatures, so
history never holds a tool call without its result. The caller then trims that
text to what the student actually heard (``StateManager.record_interruption``).

Where the rest lives:
  policy.py      anti-loop breaker and mode switching (pure rules)
  context.py     system prompt, current-turn message, whiteboard rule
  sentences.py   streamed text -> sentences
  directives.py  the per-mode directive texts
  tools.py       tool schemas and execution (sync state tools vs async jobs)
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import AsyncIterator, Optional, Sequence, Union

from backend.agents.context import TurnContext, update_whiteboard, user_message
from backend.agents.directives import DIRECTIVES
from backend.agents.policy import Transition, apply_assessment, next_mode_after_reply
from backend.agents.sentences import SentenceSplitter
from backend.agents.tools import ASSESS, CALIBRATE, ToolExecutor, parse_args, tool_definitions
from backend.jobs.registry import JobRegistry
from backend.llm.history import strip_images, trim_and_sanitize_turns
from backend.llm.router import ModelRouter
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ModelResponse,
    TextDelta,
    TextPart,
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
    reply_text: str  # everything generated for speech (may be more than was heard)
    directive: str  # directive key the reply was written under
    assessment: Optional[Assessment] = None
    tripped: bool = False
    whiteboard_attached: bool = False
    tool_calls: list[str] = field(default_factory=list)
    model_calls: int = 0
    cancelled: bool = False
    calibrated: bool = False  # set_calibration succeeded this turn


@dataclass(frozen=True)
class SentenceEvent:
    turn_id: str
    seq: int  # 0-based position of this sentence in the turn
    text: str


@dataclass(frozen=True)
class TurnDone:
    result: TeacherTurnResult


TurnEvent = Union[SentenceEvent, TurnDone]


@dataclass
class _Turn:
    """Mutable state of the turn in progress."""

    ctx: TurnContext
    result: TeacherTurnResult
    messages: list[CanonicalMessage]
    spoken: list[str] = field(default_factory=list)  # sentences emitted so far
    in_flight: str = ""  # text of the streaming step not yet stored as a message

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

    async def run_turn(self, *args, **kwargs) -> TeacherTurnResult:
        """Run a whole turn and return its result (no streaming)."""
        async for event in self.stream_turn(*args, **kwargs):
            if isinstance(event, TurnDone):
                return event.result
        raise RuntimeError("stream_turn ended without TurnDone")  # pragma: no cover

    async def stream_turn(
        self,
        project_state: ProjectState,
        session_state: SessionState,
        user_text: str,
        slide_png: Optional[bytes],
        whiteboard_png: Optional[bytes] = None,
        whiteboard_summary: Optional[str] = None,
        *,
        slide_text: Optional[str] = None,
        turn_id: Optional[str] = None,
    ) -> AsyncIterator[TurnEvent]:
        session = session_state
        turn_id = turn_id or f"turn_{uuid.uuid4().hex[:10]}"
        session.active_turn_id = turn_id

        attach_wb = update_whiteboard(session, whiteboard_png, whiteboard_summary)
        first = user_message(turn_id, session, user_text, slide_png, whiteboard_png if attach_wb else None)
        turn = _Turn(
            ctx=TurnContext(project_state, session, list(session.pending_events), slide_text),
            result=TeacherTurnResult(turn_id, "", session.mode.value, whiteboard_attached=attach_wb),
            messages=[first],
        )

        finished = False
        try:
            if session.mode == TutorMode.SOCRATIC_PROBE:
                await self._assessment_phase(turn)
            async for sentence in self._reply_phase(turn):
                yield sentence
            finished = True
        finally:
            # Runs on normal completion, cancellation (barge-in) and errors alike,
            # so the session never loses a turn the student partly heard.
            if not finished:
                turn.result.cancelled = True
                if turn.in_flight.strip():
                    turn.messages.append(
                        CanonicalMessage(role="assistant", parts=[TextPart(text=turn.in_flight.strip())], turn_id=turn_id)
                    )
            self._finish(turn)
        yield TurnDone(turn.result)

    # phases

    async def _assessment_phase(self, turn: _Turn) -> None:
        message = await self._generate(turn, "SOCRATIC_PROBE", tool_definitions(), ForcedTool(name=ASSESS))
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

    async def _reply_phase(self, turn: _Turn) -> AsyncIterator[SentenceEvent]:
        tools = tool_definitions(exclude=frozenset({ASSESS}))

        def handle(call: ToolCallPart) -> dict:
            if call.name == ASSESS:
                return {"status": "error", "error": "assessment already recorded this turn"}
            outcome = self.tools.execute(call, turn.ctx.project, turn.ctx.session)
            if call.name == CALIBRATE and outcome.get("status") == "calibrated":
                turn.result.calibrated = True
            return outcome

        for _ in range(MAX_REPLY_STEPS):
            splitter = SentenceSplitter()
            message: Optional[CanonicalMessage] = None
            async for event in self._stream(turn, turn.result.directive, tools, "auto"):
                if isinstance(event, TextDelta):
                    turn.in_flight += event.text
                    for sentence in splitter.feed(event.text):
                        yield self._emit(turn, sentence)
                else:
                    message = event.message.model_copy(update={"turn_id": turn.turn_id})
            for sentence in splitter.flush():
                yield self._emit(turn, sentence)
            assert message is not None, "provider stream ended without a final ModelResponse"
            turn.messages.append(message)
            turn.in_flight = ""
            if not message.tool_calls:
                break
            self._run_tool_calls(turn, message, handle)

    def _finish(self, turn: _Turn) -> None:
        session, result = turn.ctx.session, turn.result
        result.reply_text = " ".join(turn.spoken)
        new_mode = next_mode_after_reply(
            session.mode, result.reply_text, result.tripped, result.directive, result.calibrated
        )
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

    @staticmethod
    def _emit(turn: _Turn, sentence: str) -> SentenceEvent:
        event = SentenceEvent(turn.turn_id, len(turn.spoken), sentence)
        turn.spoken.append(sentence)
        return event

    def _request(self, turn: _Turn, directive: str) -> tuple[list[CanonicalMessage], str]:
        turn.result.model_calls += 1
        history = trim_and_sanitize_turns(turn.ctx.session.recent_turns + turn.messages, MAX_RECENT_TURNS)
        return history, turn.ctx.system_prompt(directive)

    async def _generate(
        self, turn: _Turn, directive: str, tools: Sequence[ToolDefinition], tool_choice: ToolChoice
    ) -> CanonicalMessage:
        """One non-streamed model call; appends and returns the assistant message."""
        history, system = self._request(turn, directive)
        response: ModelResponse = await self.router.generate(
            self.role, history, system=system, tools=tools, tool_choice=tool_choice  # type: ignore[arg-type]
        )
        message = response.message.model_copy(update={"turn_id": turn.turn_id})
        turn.messages.append(message)
        return message

    def _stream(self, turn: _Turn, directive: str, tools: Sequence[ToolDefinition], tool_choice: ToolChoice):
        history, system = self._request(turn, directive)
        return self.router.stream(self.role, history, system=system, tools=tools, tool_choice=tool_choice)  # type: ignore[arg-type]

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


async def run_teacher_turn(
    project_state: ProjectState,
    session_state: SessionState,
    user_text: str,
    slide_png: Optional[bytes],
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
    return await agent.run_turn(
        project_state, session_state, user_text, slide_png, whiteboard_png, whiteboard_summary,
        slide_text=slide_text,
    )
