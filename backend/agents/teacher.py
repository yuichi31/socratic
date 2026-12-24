"""Teacher Agent: runs one conversational turn, streaming the reply.

A turn has up to two phases:

1. **Assessment** (SOCRATIC_PROBE only). One non-streamed call, on the
   ``assessor_fast`` role (a small fast model), forced to call
   ``record_turn_assessment``. The policy (``policy.apply_assessment``)
   updates ``probe_attempts`` / ``mode`` and picks the directive for the reply.
   Because this happens *before* the reply is written, a circuit-breaker trip
   changes the reply in the same turn, not the next one. An incorrect answer's
   misconception is logged here too, so the reply doesn't open with a
   ``log_misconception`` call (which would delay speech by a whole model call).
2. **Reply**. Streamed, ``tool_choice="auto"``, with ``record_turn_assessment``
   removed so an answer is never counted twice. Text is cut into sentences
   (``SentenceEvent``) as it arrives, so speech can start before the reply is
   finished. If the model calls tools, they run and the model is called again
   (at most MAX_REPLY_STEPS calls).

``stream_turn`` yields SentenceEvents, then one TurnDone. ``run_turn`` is the
same thing without streaming, for evals and tests.

Failure: if a model call fails before anything was spoken, the turn is not
recorded and ``mode`` / ``probe_attempts`` are restored, so the student can
simply try again.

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

import re
import uuid
from dataclasses import dataclass, field
from typing import AsyncIterator, Optional, Sequence, Union

from backend.agents.context import TurnContext, update_whiteboard, user_message
from backend.agents.directives import DIRECTIVES, directive_text
from backend.agents.pointing import aim
from backend.agents.policy import Transition, apply_assessment, asked_value, asks_question, asks_to_be_told, intent_directive, next_mode_after_reply
from backend.agents.sentences import SentenceSplitter
from backend.agents.style import ANNOTATE, disabled_tools
from backend.agents.tools import ASSESS, CALIBRATE, MOVE_VALUE, SHOWING_TOOLS, SYNC_TOOLS, ToolExecutor, parse_args, tool_definitions, written_calls
from backend.curriculum.progress import record_concept_evidence, record_misconception
from backend.jobs.registry import JobRegistry
from backend.llm.history import strip_images, trim_and_sanitize_turns
from backend.llm.providers.base import ProviderError
from backend.llm.router import ModelRouter
from backend.speech.cadence import CADENCE_STYLES, CadenceParser, default_cadence, strip_cadence_tag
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
from backend.state.models import (
    MAX_RECENT_TURNS, Assessment, ExtraSlide, ProjectState, SessionState, SlideAnnotation, TurnIntent, TutorMode,
)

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
    failed: bool = False  # a model call failed before anything was spoken; the turn was not recorded
    calibrated: bool = False  # set_calibration succeeded this turn
    misconception_logged: bool = False  # the assessment step logged a misconception
    cadence: Optional[str] = None


@dataclass(frozen=True)
class SentenceEvent:
    turn_id: str
    seq: int  # 0-based position of this sentence in the turn
    text: str
    cadence: Optional[str] = None


@dataclass(frozen=True)
class SlideAnnotationEvent:
    turn_id: str
    annotation: SlideAnnotation


@dataclass(frozen=True)
class SlideChangeEvent:
    turn_id: str
    slide_index: int


@dataclass(frozen=True)
class SlideValueEvent:
    """The tutor moved a quantity on the slide."""

    turn_id: str
    id: str
    to: float


@dataclass(frozen=True)
class TurnDone:
    result: TeacherTurnResult


TurnEvent = Union[SentenceEvent, SlideAnnotationEvent, SlideChangeEvent, SlideValueEvent, TurnDone]


# "[Probe_narrow]", "[brisk]": meant for the app, and sometimes written into the reply.
_STAGE_DIRECTION = re.compile(rf"(?<!\S)\[(?:directive:\s*)?(?:{'|'.join([*DIRECTIVES, *CADENCE_STYLES])})\]\s*", re.I)


# "thought The student is on slide 3. The goal is to...": a small model's reasoning, sent as if it were the reply.
_PLANNING_ALOUD = re.compile(r"\W*\S{0,16}?thought\s+(?:the (?:student|user|goal)|i (?:should|need|will|must)|\*|1\.)", re.I)


def _said(text: str) -> str:
    return _STAGE_DIRECTION.sub("", written_calls(text)[0] if "[" in text else text).strip()


@dataclass
class _Turn:
    """Mutable state of the turn in progress."""

    ctx: TurnContext
    result: TeacherTurnResult
    messages: list[CanonicalMessage]
    spoken: list[str] = field(default_factory=list)  # sentences emitted so far
    said: list[list[str]] = field(default_factory=list)  # the same, as bare words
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
        assessor_role: str = "assessor_fast",
    ) -> None:
        self.router = router
        self.jobs = jobs
        self.role = role
        self.assessor_role = assessor_role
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
        prev_slide_summary: Optional[str] = None,
        next_slide_summary: Optional[str] = None,
        deck_outline: Optional[str] = None,
        teaching_notes: Optional[str] = None,
        covered_slides: Optional[Sequence[int]] = None,
        turn_id: Optional[str] = None,
        on_screen_extra: Optional[ExtraSlide] = None,
        elsewhere: Optional[Sequence[str]] = None,
        intent: Optional[TurnIntent] = None,
    ) -> AsyncIterator[TurnEvent]:
        session = session_state
        turn_id = turn_id or f"turn_{uuid.uuid4().hex[:10]}"
        session.active_turn_id = turn_id

        before_wb = (session.last_whiteboard_hash, session.last_whiteboard_summary)
        attach_wb = update_whiteboard(session, whiteboard_png, whiteboard_summary)
        first = user_message(turn_id, session, user_text, slide_png, whiteboard_png if attach_wb else None)
        turn = _Turn(
            ctx=TurnContext(
                project_state, session, list(session.pending_events), slide_text,
                prev_slide_summary=prev_slide_summary, next_slide_summary=next_slide_summary,
                deck_outline=deck_outline, covered_slides=list(covered_slides or ()),
                teaching_notes=teaching_notes, on_screen_extra=on_screen_extra, elsewhere=list(elsewhere or ()),
            ),
            result=TeacherTurnResult(turn_id, "", session.mode.value, whiteboard_attached=attach_wb),
            messages=[first],
        )

        finished = False
        before = (session.mode, session.probe_attempts, session.hints_given)
        try:
            if intent is None and session.mode == TutorMode.SOCRATIC_PROBE and asks_to_be_told(user_text):
                intent = "explain"
            if intent is not None:
                # A request for help or a drawn guess, not an answer: nothing to assess.
                turn.result.directive = intent_directive(session, intent)
            elif session.mode == TutorMode.SOCRATIC_PROBE:
                await self._assessment_phase(turn)
            asked = asked_value(user_text, session.slide_knobs) if intent is None and turn.result.assessment is None else None
            if asked is not None:
                knob, knob.value = asked
                turn.ctx.moved = knob
                yield SlideValueEvent(turn_id, knob.id, knob.value)
            async for sentence in self._reply_phase(turn):
                yield sentence
            finished = True
        except Exception:
            if not turn.spoken:
                # Nothing was said: forget the turn so a retry starts clean.
                turn.result.failed = True
                session.mode, session.probe_attempts, session.hints_given = before
                session.last_whiteboard_hash, session.last_whiteboard_summary = before_wb
                session.active_turn_id = None
            raise
        finally:
            # Runs on normal completion, cancellation (barge-in) and errors alike,
            # so the session never loses a turn the student partly heard.
            if turn.result.failed:
                pass
            elif not finished:
                turn.result.cancelled = True
                if turn.in_flight.strip():
                    turn.messages.append(
                        CanonicalMessage(role="assistant", parts=[TextPart(text=turn.in_flight.strip())], turn_id=turn_id)
                    )
                self._finish(turn)
            else:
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
            outcome = {
                "status": "recorded",
                "assessment": transition.assessment,
                "probe_attempt": transition.attempt,
                "circuit_breaker": transition.tripped,
            }
            session = turn.ctx.session
            if transition.assessment is None:  # nothing was answered, so nothing was learned about what they know
                outcome = {"status": "recorded", "next_instruction": directive_text(transition.directive)}
                return outcome
            has_misconception = args.assessment == "incorrect" and bool(args.misconception.strip())
            concept_name = (args.concept or "").strip() or (args.misconception.strip() if has_misconception else "")
            if has_misconception or concept_name:
                score_map = {"correct": 1.0, "partial": 0.55, "incorrect": 0.2, "no_idea": 0.1}
                def _apply_eval(p: ProjectState) -> dict:
                    res: dict = {}
                    if has_misconception:
                        res = record_misconception(
                            p, session.active_chapter_id, args.misconception.strip()[:80], args.misconception.strip(),
                            session.current_slide_index,
                        )
                    if concept_name:
                        res["concept"] = record_concept_evidence(p, session.active_chapter_id, concept_name, score_map[args.assessment])
                    return res

                logged = self.tools.apply(turn.ctx.project, _apply_eval)
                if has_misconception:
                    outcome["misconception"] = logged.get("status")
                    turn.result.misconception_logged = True
            outcome["next_instruction"] = directive_text(transition.directive, turn.result.misconception_logged)
            return outcome

        self._run_tool_calls(turn, message, handle)
        if transition is not None:
            turn.result.directive = transition.directive
            turn.result.assessment = transition.assessment
            turn.result.tripped = transition.tripped

    async def _reply_phase(self, turn: _Turn) -> AsyncIterator[TurnEvent]:
        tools = tool_definitions(exclude=frozenset({ASSESS}))
        off = disabled_tools(turn.ctx.session.style)
        if not turn.ctx.session.slide_knobs or turn.ctx.moved:
            off |= {MOVE_VALUE}
        tools = [t for t in tools if t.name not in off]
        pending_annotations: list[SlideAnnotation] = []
        pending_slides: list[int] = []
        pending_values: list[SlideValueEvent] = []

        def handle(call: ToolCallPart) -> dict:
            if call.name == ASSESS:
                return {"status": "error", "error": "assessment already recorded this turn"}
            if call.name in off:
                return {"status": "error", "error": "the student has turned this off"}
            if call.name == ANNOTATE:
                call = call.model_copy(update={"arguments": aim(call.arguments, turn.ctx.teaching_notes)})
            outcome = self.tools.execute(call, turn.ctx.project, turn.ctx.session)
            if call.name == CALIBRATE and outcome.get("status") == "calibrated":
                turn.result.calibrated = True
            if call.name == "annotate_slide" and outcome.get("status") == "annotated":
                pending_annotations.append(SlideAnnotation.model_validate(outcome["annotation"]))
            if call.name == "go_to_slide" and outcome.get("status") == "moved":
                pending_slides.append(int(outcome["slide_index"]))
            if call.name == MOVE_VALUE and outcome.get("status") == "moved":
                pending_values.append(SlideValueEvent(turn.turn_id, outcome["id"], outcome["to"]))
            return outcome

        chapter = (
            turn.ctx.project.chapter(turn.ctx.session.active_chapter_id)
            if turn.ctx.session.active_chapter_id
            else turn.ctx.project.chapter_for_slide(turn.ctx.session.current_slide_index)
        )
        fallback_cadence = default_cadence(turn.result.directive, chapter.depth if chapter else None)

        def waiting() -> list[TurnEvent]:
            """What the tools just did on the slide, for the browser."""
            out: list[TurnEvent] = [SlideAnnotationEvent(turn.turn_id, a) for a in pending_annotations]
            out += [SlideChangeEvent(turn.turn_id, i) for i in pending_slides] + pending_values
            for done in (pending_annotations, pending_slides, pending_values):
                done.clear()
            return out

        planning = False
        aloud = 0  # replies that turned out to be the model's private planning

        def say(sentence: str) -> list[TurnEvent]:
            """A sentence, after anything it does. Small models sometimes write a tool call into the reply instead of making it."""
            nonlocal planning
            planning = planning or (not turn.spoken and bool(_PLANNING_ALOUD.match(sentence)))
            if planning:
                return []
            text, calls = written_calls(sentence)
            for call in calls:
                if call.name in SYNC_TOOLS:
                    handle(call)
            event = self._emit(turn, text, fallback_cadence)
            return waiting() + ([event] if event else [])

        for step in range(MAX_REPLY_STEPS):
            choice: ToolChoice = "none" if step == MAX_REPLY_STEPS - 1 else "auto"
            splitter = SentenceSplitter()
            # Until something is spoken, any step may open with a tag: a step that only calls tools comes first
            # when the tutor draws on the slide before talking.
            parser = CadenceParser() if not turn.spoken else None
            message: Optional[CanonicalMessage] = None
            planning = False
            async for event in self._stream(turn, turn.result.directive, tools, choice):
                if isinstance(event, TextDelta):
                    chunk = parser.feed(event.text) if parser is not None else event.text
                    if parser is not None and parser.cadence:
                        turn.result.cadence = parser.cadence
                    if chunk:
                        turn.in_flight += chunk
                        for sentence in splitter.feed(chunk):
                            for out in say(sentence):
                                yield out
                else:
                    message = event.message.model_copy(update={"turn_id": turn.turn_id})
            if parser is not None:
                tail = parser.flush()
                if tail:
                    turn.in_flight += tail
                    for sentence in splitter.feed(tail):
                        for out in say(sentence):
                            yield out
            for sentence in splitter.flush():
                for out in say(sentence):
                    yield out
            if message is None:
                raise ProviderError("provider stream ended without a final ModelResponse")
            if planning:  # drop it all and ask again
                turn.in_flight, turn.result.cadence, aloud = "", None, aloud + 1
                if aloud > 1:
                    raise ProviderError("the model wrote its planning instead of a reply")
                continue
            if parser is not None:
                parsed, message = self._strip_message_cadence(message)
                if parsed:
                    turn.result.cadence = parsed
            if turn.result.cadence is None and turn.spoken:
                turn.result.cadence = fallback_cadence
            turn.messages.append(message.model_copy(update={"parts": [
                p.model_copy(update={"text": _said(p.text)}) if isinstance(p, TextPart) and "[" in p.text else p for p in message.parts
            ]}))  # history shows the reply as the student had it, so the model doesn't copy its own slips
            turn.in_flight = ""
            if not message.tool_calls:
                break
            self._run_tool_calls(turn, message, handle)
            for done in waiting():
                yield done
            if asks_question(" ".join(turn.spoken)) and all(c.name in SHOWING_TOOLS for c in message.tool_calls):
                break  # it has said its piece and asked: another call could only say it again

    def _finish(self, turn: _Turn) -> None:
        session, result = turn.ctx.session, turn.result
        result.reply_text = " ".join(turn.spoken)
        new_mode = next_mode_after_reply(
            session.mode, result.reply_text, result.tripped, result.directive, result.calibrated
        )
        if new_mode != TutorMode.SOCRATIC_PROBE:
            session.probe_attempts = 0
        session.mode = new_mode
        if result.directive not in ("HINT", "REPLY"):
            session.hints_given = 0  # the question the hints belonged to is no longer the open one
        # Stored history never keeps image bytes; the next turn attaches fresh ones.
        trimmed = trim_and_sanitize_turns(session.recent_turns + turn.messages, MAX_RECENT_TURNS)
        session.recent_turns = [strip_images(m) for m in trimmed]
        for event in turn.ctx.delivered_events:
            if event in session.pending_events:
                session.pending_events.remove(event)

    # building blocks

    @staticmethod
    def _emit(turn: _Turn, sentence: str, default: Optional[str] = None) -> Optional[SentenceEvent]:
        sentence = _said(sentence)
        words = re.findall(r"\w+", sentence.lower())
        if not words or (len(words) > 3 and words in turn.said):
            return None  # small models repeat themselves after a tool call
        turn.said.append(words)
        cadence = turn.result.cadence or default
        turn.result.cadence = cadence
        event = SentenceEvent(turn.turn_id, len(turn.spoken), sentence, cadence=cadence)
        turn.spoken.append(sentence)
        return event

    @staticmethod
    def _strip_message_cadence(message: CanonicalMessage) -> tuple[Optional[str], CanonicalMessage]:
        parts = []
        found: Optional[str] = None
        done = False
        for part in message.parts:
            if not done and isinstance(part, TextPart) and part.text:
                done = True
                found, clean = strip_cadence_tag(part.text)
                if found is not None:
                    if clean or part.provider_metadata:
                        parts.append(part.model_copy(update={"text": clean}))
                    continue
            parts.append(part)
        if found is None:
            return None, message
        return found, message.model_copy(update={"parts": parts})

    def _request(self, turn: _Turn, directive: str) -> tuple[list[CanonicalMessage], str]:
        turn.result.model_calls += 1
        history = trim_and_sanitize_turns(turn.ctx.session.recent_turns + turn.messages, MAX_RECENT_TURNS)
        return history, turn.ctx.system_prompt(directive, turn.result.misconception_logged)

    async def _generate(
        self, turn: _Turn, directive: str, tools: Sequence[ToolDefinition], tool_choice: ToolChoice
    ) -> CanonicalMessage:
        """The assessment call (non-streamed, on the assessor role); appends and returns the assistant message."""
        history, system = self._request(turn, directive)
        response: ModelResponse = await self.router.generate(
            self.assessor_role, history, system=system, tools=tools, tool_choice=tool_choice,  # type: ignore[arg-type]
            purpose="teacher.assess",
        )
        message = response.message.model_copy(update={"turn_id": turn.turn_id})
        turn.messages.append(message)
        return message

    def _stream(self, turn: _Turn, directive: str, tools: Sequence[ToolDefinition], tool_choice: ToolChoice):
        history, system = self._request(turn, directive)
        return self.router.stream(
            self.role, history, system=system, tools=tools, tool_choice=tool_choice,  # type: ignore[arg-type]
            purpose="teacher.reply",
        )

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
