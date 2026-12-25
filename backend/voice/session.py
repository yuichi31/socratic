"""VoiceSession: one student's live study session, independent of the transport.

The WebSocket handler (``backend.api.ws``) parses messages and calls the
``on_*`` methods; every outgoing message goes through ``send``. A turn runs as
a background task so an interrupt can arrive and cancel it:

  utterance -> STT -> TeacherAgent.stream_turn --sentences--> TTS -> audio
                                                 \\-> sentence text (for the transcript panel)

Generation and speech overlap: the TTS worker speaks sentence N while the
teacher is still writing sentence N+1.

Barge-in: the browser stops playback at once and sends ``interrupt`` with the
milliseconds it actually played. The turn task is cancelled (the teacher still
records the partial turn), the timeline converts spoken_ms into heard text,
and the stored reply is cut down to it.

If TTS fails (e.g. no API key), sentences still arrive as text, so the session
degrades to text instead of stopping. If a model call fails before anything
was said, the error carries ``retry_text`` so the browser can offer "Try again".

Background work (Phase 3), through ``services.jobs``:
  * the Teacher's async tools (draw_diagram, fact_check_slide, make_slide) run while it talks;
    this session is the jobs' browser channel (``request_render`` / ``show_diagram`` /
    ``show_extra_slide``) and forwards every status change as a ``job`` message. While the student
    has an extra slide open, a turn is about that slide: its PNG and context replace the deck slide's;
  * while seats are swapped (``on_pupil``) turns go to a pupil the student is teaching instead of the tutor; the pupil
    then sits a quiz, and its mark counts as the student's (``agents/pupil.py``);
  * the Scribe takes notes every few turns and on chapter changes, and writes
    the rolling summary when the session closes.

Telemetry: every turn runs inside a ``tag(session_id, project_id, turn_id)``
scope, so its model calls are attributed; the turn's timings are recorded and
a ``stats`` message follows each turn.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import time
import uuid
from dataclasses import dataclass, replace
from typing import Awaitable, Callable, Literal, Optional

from pydantic import BaseModel

from backend.agents.pupil import VOICE as PUPIL_VOICE, VOICE_STYLE as PUPIL_STYLE, PaperQuestion, PupilAgent, sit_quiz, visit_for, write_questions
from backend.agents.style import word_limit
from backend.agents.teacher import SentenceEvent, SlideAnnotationEvent, SlideChangeEvent, SlideValueEvent, TeacherAgent, TurnDone
from backend.authoring.persist import extra_key, spec_key
from backend.knowledge.graph import elsewhere
from backend.knowledge.service import read_map
from backend.curriculum.assignments import recap_text
from backend.curriculum.progress import existing_recap, recap_span, record_concept_evidence, resolve_misconception, set_notes_mode
from backend.jobs.registry import Job, JobContext
from backend.llm.router import ModelCallError
from backend.services import Services
from backend.speech.base import SpeechError
from backend.speech.cadence import VALID_VOICES, style_for_cadence
from backend.state.models import (
    Diagram, ExtraSlide, HelpKind, NotesMode, ProjectState, PupilVisit, SessionState, SlideKnob, TurnIntent, TutorMode, TutorStyle,
)
from backend.telemetry import TurnTimings, tag
from backend.voice import protocol as p
from backend.voice.timeline import SpokenTimeline
from backend.workers.scribe import NOTES_EVERY_TURNS, format_transcript, summarize_session, write_notes

log = logging.getLogger(__name__)

Send = Callable[[BaseModel], Awaitable[None]]
RENDER_TIMEOUT_S = 30
CLOSE_TIMEOUT_S = 40  # final notes + summary when the session ends
HELP_TEXT: dict[str, str] = {  # what a help request looks like in the transcript and the model's history
    "hint": "Can I have a hint?",
    "explain": "Just explain it to me.",
}
MAX_NOTICE_CHARS = 200
PACING = " The next slide follows by itself, so don't end on a question unless this one is worth stopping for."
ARRIVAL = "[The pupil sits down]"  # the turn in which it speaks first
EXPLORED = "[The student moved"  # how that update opens, so a newer one replaces it
RECAP_LEAD_SLIDES = 1  # start writing a recap this many slides before its breakpoint


@dataclass
class RenderResult:
    png: Optional[bytes] = None
    error: Optional[str] = None


@dataclass
class LogLine:
    turn_id: str
    speaker: str  # "Student" | "Tutor"
    text: str
    slide_index: int = 0


def _ms(since: float) -> float:
    return round((time.perf_counter() - since) * 1000, 1)


def _one_line(slide) -> Optional[str]:
    if slide is None or not slide.text:
        return None
    text = " ".join(slide.text.split())
    return text[:120] if text else None


def _first_sentence(exc: Exception) -> str:
    """Vendor errors run to a paragraph of links; the student gets the first sentence, the log gets it all."""
    text = " ".join(str(exc).split()) or type(exc).__name__
    head = text.split(". ")[0].rstrip(".")
    head = head[:1].upper() + head[1:]
    return (head if len(head) <= MAX_NOTICE_CHARS else head[: MAX_NOTICE_CHARS - 1] + "…") + "."


class VoiceSession:
    def __init__(self, services: Services, project: ProjectState, session: SessionState, send: Send) -> None:
        self.services = services
        self.project = project
        self.session = session
        self.send = send
        self.agent = TeacherAgent(services.router, services.jobs, state_manager=services.state)
        self._task: Optional[asyncio.Task] = None
        self._turn_id: Optional[str] = None
        self._timeline = SpokenTimeline()
        self._whiteboard_png: Optional[bytes] = None
        self._whiteboard_summary: Optional[str] = None
        self._tts_broken = False
        self._turn_tts_failed = False
        self._tts_pause_told = False
        self._renders: dict[tuple[str, int], asyncio.Future] = {}
        self._log: list[LogLine] = []  # the whole session's conversation, for notes and the summary
        self._noted_upto = 0  # _log index of the first line the Scribe hasn't seen
        self._turns_since_notes = 0
        self._timings: Optional[TurnTimings] = None
        self._turn_start = 0.0
        self._covered_slides: set[int] = set()
        self._elsewhere_by_chapter: dict[Optional[str], list[str]] = {}
        self._knobs_of = ""  # the slide whose movable values are loaded
        self._deck_outline: Optional[str] = None
        self._voice: Optional[str] = None
        self._auto_flip: bool = False
        self._speak_replies: bool = True
        self._write_recaps: bool = True
        self._notes_mode: NotesMode = project.notes_mode
        self._recaps_requested: set[tuple[str, int, int]] = set()
        self.pupil = PupilAgent(services.router)
        self._pupil_questions: Optional[asyncio.Task] = None  # written while the student teaches
        self._pupil_quiz: Optional[asyncio.Task] = None
        self._pupil_met: list[str] = []  # wrong ideas that were taught away in this session

    @classmethod
    def start(cls, services: Services, project_id: str, send: Send, user_id: str = "local") -> "VoiceSession":
        project = services.state.get_project(user_id, project_id)
        session = services.state.start_session(user_id, project_id)
        voice = cls(services, project, session, send)
        services.jobs.attach(JobContext(session=session, services=services, client=voice), listener=voice._on_job)
        return voice

    async def warm_up(self) -> None:
        """Open model and speech connections before the first turn (best effort, free)."""
        calls = [self.services.router.warm("teacher_fast"), self.services.router.warm("assessor_fast")]
        try:
            calls += [self.services.stt.warm(), self.services.tts.warm()]
        except Exception:  # speech not configured: the first turn reports it
            pass
        results = await asyncio.gather(*calls, return_exceptions=True)
        for result in results:
            if isinstance(result, Exception):
                log.info("warm-up skipped: %s", result)

    # inbound

    @property
    def _quizzing(self) -> bool:
        """The pupil is sitting its quiz: it can't be told anything now."""
        return self._pupil_quiz is not None and not self._pupil_quiz.done()

    async def on_utterance(self, audio: bytes, mime_type: str) -> None:
        if self._quizzing:
            return
        await self._begin_turn(lambda turn_id: self._transcribe(turn_id, audio, mime_type))

    async def on_text(self, text: str) -> None:
        if self._quizzing:
            return

        async def given(turn_id: str) -> str:
            return text

        await self._begin_turn(given)

    async def on_start_lecture(self) -> None:
        """Review the whole deck, syllabus, and prior progress, then open by narrating the current slide."""
        self._refresh_project()
        idx = self.session.current_slide_index
        self._prepare_recap(idx)
        self.session.mode = TutorMode.EXPLAIN
        self.session.probe_attempts = 0
        self.session.debrief_assignment_id = None
        await self._send_state()
        pacing = PACING if self._auto_flip else ""
        limit = f" in at most {word_limit(self.session.style)} words"
        if self.project.rolling_summary:
            prompt = f"[Resuming lecture] Say where we left off in at most 12 words, then teach slide {idx + 1}{limit}.{pacing}"
        elif idx > 0:
            prompt = f"[Starting at slide {idx + 1}] Teach it{limit}. No recap: we have just sat down.{pacing}"
        else:
            prompt = f"[Opening lecture] Open with the question this lecture answers, in one short sentence, then teach slide {idx + 1}{limit}.{pacing}"

        async def opening(turn_id: str) -> str:
            return prompt

        await self._begin_turn(opening, announce=False)

    async def on_interrupt(self, turn_id: str, spoken_ms: float) -> None:
        if turn_id != self._turn_id:
            return  # stale: a newer turn already started
        await self._cancel_running()
        heard = self._timeline.heard_text(spoken_ms)
        visit = self.session.pupil
        if visit is not None and visit.lines and visit.lines[-1][0] == "pupil":
            visit.lines[-1] = ("pupil", heard or "…")
        try:
            self.services.state.record_interruption(self.session, turn_id, heard)
        except KeyError:
            pass  # cut off before the tutor said anything
        interrupted_line = f"{heard} [interrupted]" if heard else "[interrupted]"
        updated = False
        for line in self._log:
            if line.turn_id == turn_id and line.speaker == "Tutor":
                line.text = interrupted_line
                updated = True
        if not updated and any(line.turn_id == turn_id and line.speaker == "Student" for line in self._log):
            self._log.append(LogLine(turn_id, "Tutor", interrupted_line, slide_index=self.session.current_slide_index))
        await self.send(p.Interrupted(turn_id=turn_id, heard_text=heard))
        await self._send_state()

    async def on_slide(self, index: int, narrate: bool = False) -> None:
        self._refresh_project()
        if self.project.total_slides and index >= self.project.total_slides:
            await self.send(p.ErrorMessage(message=f"slide {index} is out of range"))
            return
        narrate = narrate and self.session.pupil is None  # the student is the one teaching now
        previous = self.session.active_chapter_id
        previous_slide = self.session.current_slide_index
        self.session.current_slide_index = index
        self._sync_viewing_extra()
        chapter = self.project.chapter_for_slide(index)
        self.session.active_chapter_id = chapter.chapter_id if chapter else None
        self.services.state.update_project(
            self.session.user_id, self.session.project_id, lambda p: setattr(p, "last_slide_index", index)
        )
        if previous and previous != self.session.active_chapter_id:
            self._take_notes(previous, slide_index=previous_slide)  # finish the old chapter's notes
        self._prepare_recap(index)
        if narrate and self.services.slides.get(self.session.user_id, self.session.project_id, index) is None:
            # A slide the build has not saved yet (or never will, if it failed): there is nothing to teach
            # from, so say so instead of starting a turn about a picture that is not there.
            await self._send_state()
            await self.send(p.ErrorMessage(message=f"Slide {index + 1} is still being drawn; I'll teach it when it's ready."))
            return
        if narrate:
            self.session.mode = TutorMode.EXPLAIN
            self.session.probe_attempts = 0
            self.session.debrief_assignment_id = None
            await self._send_state()
            pacing = PACING if self._auto_flip else ""
            limit = f" in at most {word_limit(self.session.style)} words"
            prompt = (
                f"[Moved to slide {index + 1}] Teach it{limit}. Link it to the last slide only if the point depends on that.{pacing}"
            )

            async def slide_prompt(turn_id: str) -> str:
                return prompt

            await self._begin_turn(slide_prompt, announce=False)
        else:
            await self._send_state()

    async def on_whiteboard(self, png: bytes, summary: Optional[str]) -> None:
        """Store the latest sketch; it goes to the model with the next turn."""
        self._whiteboard_png, self._whiteboard_summary = png, summary

    async def on_mode(self, mode: TutorMode) -> None:
        if self.session.pupil is not None:
            return  # the sketchpad may open and close; the student goes on teaching
        self.session.mode = mode
        if mode != TutorMode.SOCRATIC_PROBE:
            self.session.probe_attempts = 0
        if mode != TutorMode.ASSIGNMENT_DEBRIEF:
            self.session.debrief_assignment_id = None
        await self._send_state()

    async def on_voice(self, voice: str) -> None:
        if voice not in VALID_VOICES:
            await self.send(p.ErrorMessage(message=f"Unknown voice {voice!r}"))
            return
        self._voice = voice
        self._tts_broken = False

    async def on_help(self, kind: HelpKind) -> None:
        """A hint, or the explanation, instead of an answer. The turn skips the assessment (see ``policy``)."""

        async def request(turn_id: str) -> str:
            return HELP_TEXT[kind]

        await self._begin_turn(request, intent=kind)

    async def on_explored(self, slide_index: int, values: dict[str, float], reading: str) -> None:
        """The student moved something on the slide. The tutor hears of it with the next turn; only the latest counts."""
        if slide_index != self.session.current_slide_index:
            return
        self._load_knobs()
        moved = [k for k in self.session.slide_knobs if k.id in values and abs(values[k.id] - k.value) > 1e-9]
        if not moved:
            return
        before = {k.id: k.value for k in moved}
        for knob in moved:
            knob.value = max(knob.min, min(knob.max, values[knob.id]))
        events = self.session.pending_events
        events[:] = [e for e in events if not e.startswith(EXPLORED)]
        now = ", ".join(f"{k.label or k.id} {'up' if k.value > before[k.id] else 'down'} from {before[k.id]:g} to {k.value:g}" for k in moved)
        shows = " ".join(reading.split())
        events.append(f"{EXPLORED} {now} on slide {slide_index + 1}.{f' It now reads: {shows}.' if shows else ''}]")

    async def on_guess(self, slide_index: int, close: float, summary: str) -> None:
        """The student drew a curve before seeing it: talk about the difference."""
        if self.session.pupil is not None:
            return

        async def request(turn_id: str) -> str:
            return f"[I drew my guess of the curve on slide {slide_index + 1} before seeing it. Along the axis: {summary}.]"

        await self._begin_turn(request, announce=f"I drew my guess. It matched about {round(close * 100)}%.", intent="guess")

    def _elsewhere(self) -> list[str]:
        """What the student's other topics say about this chapter. Read once per chapter: they are not studying those now."""
        chapter = self.session.active_chapter_id
        if chapter not in self._elsewhere_by_chapter:
            self._elsewhere_by_chapter[chapter] = elsewhere(
                self.session.project_id, chapter, read_map(self.services, self.session.user_id))
        return self._elsewhere_by_chapter[chapter]

    def _load_knobs(self) -> None:
        """What can be moved on the slide that is on screen. Values stay where they were moved until the slide changes."""
        s = self.session
        key = extra_key(s.user_id, s.project_id, s.viewing_extra_id, "json") if s.viewing_extra_id \
            else spec_key(s.user_id, s.project_id, s.current_slide_index)
        if key == self._knobs_of:
            return
        self._knobs_of = key
        spec = json.loads(self.services.storage.load_bytes(key)) if self.services.storage.exists(key) else {}
        s.slide_knobs = [SlideKnob(**{f: v[f] for f in ("id", "label", "value", "min", "max") if f in v})
                         for v in spec.get("values", []) if "min" in v and "max" in v]

    async def on_preferences(
        self,
        auto_flip: Optional[bool] = None,
        notes_mode: Optional[NotesMode] = None,
        speak: Optional[bool] = None,
        recaps: Optional[bool] = None,
        style: Optional[TutorStyle] = None,
    ) -> None:
        if auto_flip is not None:
            self._auto_flip = bool(auto_flip)
        if speak is not None:
            self._speak_replies = speak
        if recaps is not None:
            self._write_recaps = recaps
        if style is not None:
            self.session.style = style
        if notes_mode is not None:
            self._notes_mode = notes_mode
            self.project.notes_mode = notes_mode
            self.services.state.update_project(
                self.session.user_id, self.session.project_id, lambda proj: set_notes_mode(proj, notes_mode)
            )

    async def on_debrief(self, assignment_id: str) -> None:
        """Switch to ASSIGNMENT_DEBRIEF for a graded assignment and let the tutor open the debrief."""
        self._refresh_project()
        assignment = self.project.assignment(assignment_id)
        if assignment is None or assignment.status != "graded":
            await self.send(p.ErrorMessage(message="That assignment hasn't been graded yet."))
            return
        await self.on_pupil("leave")
        await self.on_mode(TutorMode.ASSIGNMENT_DEBRIEF)
        self.session.debrief_assignment_id = assignment_id
        score = round((assignment.score or 0) * 100)
        note = f'[I just submitted "{assignment.title}" and scored {score}%. Please go through my mistakes with me.]'

        async def system_note(turn_id: str) -> str:
            return note

        await self._begin_turn(system_note, announce=False)

    # swapped seats

    async def on_pupil(self, do: Literal["call", "quiz", "leave"]) -> None:
        if do == "call" and self.session.pupil is None:
            await self._call_pupil()
        elif do == "quiz" and self.session.pupil is not None:
            if not any(who == "teacher" for who, _ in self.session.pupil.lines):
                await self.send(p.ErrorMessage(message=f"Teach {self.session.pupil.name} something first."))
            elif not self._quizzing:
                await self._cancel_running()
                await self._tell_pupil("writing")
                self._pupil_quiz = asyncio.create_task(self._quiz_pupil(self.session.pupil))
        elif do == "leave" and self.session.pupil is not None:
            visit = self.session.pupil
            await self._cancel_running()
            self._pupil_leaves()
            await self.send(p.PupilUpdate(status="gone", name=visit.name, concept=visit.concept))
            await self._send_state()

    async def _tell_pupil(self, status: Literal["here", "writing"]) -> None:
        visit = self.session.pupil
        if visit is not None:
            await self.send(p.PupilUpdate(status=status, name=visit.name, concept=visit.concept))

    async def _call_pupil(self) -> None:
        self._refresh_project()
        visit = visit_for(self.project, self.session.current_slide_index, self._pupil_met)
        self.session.pupil, self.session.mode = visit, TutorMode.PUPIL
        self.session.probe_attempts, self.session.debrief_assignment_id = 0, None
        self._pupil_questions = asyncio.create_task(self._write_pupil_questions(visit))
        await self._tell_pupil("here")
        await self._send_state()

        async def arrival(turn_id: str) -> str:
            return ARRIVAL

        await self._begin_turn(arrival, announce=False)

    async def _write_pupil_questions(self, visit: PupilVisit) -> list[PaperQuestion]:
        chapter = self.project.chapter(visit.chapter_id) if visit.chapter_id else None
        slides = self.services.slides.list(self.session.user_id, self.session.project_id)
        first, last = chapter.slide_range if chapter else (0, len(slides))
        with tag(session_id=self.session.session_id, project_id=self.session.project_id):
            return await write_questions(self.services.router, visit, self.project.title, recap_text(slides, first, last))

    async def _quiz_pupil(self, visit: PupilVisit) -> None:
        with tag(session_id=self.session.session_id, project_id=self.session.project_id):
            try:
                try:
                    questions = await (self._pupil_questions or self._write_pupil_questions(visit))
                except Exception:  # the ones written in the background failed: once more, now that they are needed
                    questions = await self._write_pupil_questions(visit)
                paper = await sit_quiz(self.services.router, visit, self.project.title, questions)
            except Exception as exc:
                log.exception("the pupil's quiz failed")
                self._pupil_questions = None
                await self.send(p.ErrorMessage(message=f"{visit.name}'s quiz didn't work out. {_first_sentence(exc)}"))
                await self._tell_pupil("here")
                return

        def learned(project: ProjectState) -> None:
            if visit.chapter_id:
                record_concept_evidence(project, visit.chapter_id, visit.concept, paper.score)
            if visit.misconception_id and paper.changed:
                resolve_misconception(project, visit.misconception_id)

        self.services.state.update_project(self.session.user_id, self.session.project_id, learned)
        if visit.belief:
            self._pupil_met.append(visit.belief)
        missed = [a.question for a in paper.answers if a.verdict != "correct"]
        self.session.pending_events.append(
            f"[The student just taught {visit.concept} to a pupil, who then got {sum(a.verdict == 'correct' for a in paper.answers)} of {len(paper.answers)} "
            f"right in a quiz.{f' What their explanation left open: {missed[0]}' if missed else ''}]")
        self._pupil_leaves()
        await self.send(p.PupilUpdate(status="marked", name=visit.name, concept=visit.concept, paper=paper))
        await self._send_state()

    def _pupil_leaves(self) -> None:
        self.session.pupil, self.session.mode = None, TutorMode.EXPLAIN
        for task in (self._pupil_questions, self._pupil_quiz):
            if task is not None and not task.done() and task is not asyncio.current_task():
                task.cancel()
        self._pupil_questions = None

    async def on_view_extra(self, extra_id: Optional[str]) -> None:
        """The student opened (or closed, with None) an extra slide. An extra is only open on the slide it follows."""
        if extra_id is None:
            self.session.viewing_extra_id = None
            return
        self._refresh_project()
        extra = next((e for e in self.project.extra_slides if e.extra_id == extra_id), None)
        if extra is None:
            await self.send(p.ErrorMessage(message=f"no extra slide {extra_id!r}"))
            return
        if extra.after_index != self.session.current_slide_index:
            await self.send(p.ErrorMessage(message=f"that extra slide follows slide {extra.after_index + 1}"))
            return
        self.session.viewing_extra_id = extra_id

    async def on_diagram_rendered(self, job_id: str, attempt: int, png: Optional[bytes], error: Optional[str]) -> None:
        future = self._renders.get((job_id, attempt))
        if future is not None and not future.done():
            future.set_result(RenderResult(png=png, error=error))

    async def close(self) -> None:
        """End the session: stop the turn and jobs, take final notes, write the summary."""
        self._pupil_leaves()
        await self._cancel_running()
        await self.services.jobs.detach(self.session.session_id)
        for future in self._renders.values():
            if not future.done():
                future.cancel()
        summary: Optional[str] = None
        with tag(session_id=self.session.session_id, project_id=self.session.project_id):
            try:
                summary = await asyncio.wait_for(self._final_scribe(), CLOSE_TIMEOUT_S)
            except Exception as exc:  # keep the previous summary rather than lose the session close
                log.warning("session summary failed: %s", exc)
        project = self.services.state.get_project(self.session.user_id, self.session.project_id)
        self.services.state.close_session(self.session, summary or project.rolling_summary)

    # job channel (used by background workers)

    async def request_render(self, job_id: str, attempt: int, fmt: str, source: str) -> RenderResult:
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        self._renders[(job_id, attempt)] = future
        try:
            await self.send(p.DiagramRender(job_id=job_id, attempt=attempt, format=fmt, source=source))  # type: ignore[arg-type]
            return await asyncio.wait_for(future, RENDER_TIMEOUT_S)
        except asyncio.TimeoutError:
            return RenderResult(error=f"the browser did not render it within {RENDER_TIMEOUT_S} s")
        finally:
            self._renders.pop((job_id, attempt), None)

    async def show_diagram(self, job_id: str, attempt: int, diagram: Diagram) -> None:
        await self.send(
            p.DiagramReady(job_id=job_id, attempt=attempt, diagram_id=diagram.diagram_id,
                           slide_index=diagram.slide_index, format=diagram.format, source=diagram.source,
                           title=diagram.title, caption=diagram.caption)
        )

    async def show_extra_slide(self, extra: ExtraSlide) -> None:
        await self.send(p.ExtraSlideReady(extra_id=extra.extra_id, after_index=extra.after_index, title=extra.title))

    async def _on_job(self, job: Job) -> None:
        await self.send(
            p.JobUpdate(job_id=job.job_id, kind=job.kind, status=job.status,
                        summary=(job.result or {}).get("summary"), error=job.error)
        )

    # turn pipeline

    async def _begin_turn(
        self, get_text: Callable[[str], Awaitable[Optional[str]]], announce: bool | str = True,
        intent: Optional[TurnIntent] = None,
    ) -> None:
        """Start a turn as a background task. ``announce=False`` skips echoing the user text as a transcript line
        (for turns the app starts, like a debrief); a string is shown instead of it."""
        if self._task and not self._task.done():
            # The student spoke without the browser sending an interrupt (e.g. the
            # tutor hadn't started speaking yet). Assume they heard what was played.
            await self.on_interrupt(self._turn_id or "", self._timeline.total_ms)
        turn_id = f"turn_{uuid.uuid4().hex[:10]}"
        self._turn_id, self._timeline = turn_id, SpokenTimeline()
        self._turn_start = time.perf_counter()
        self._timings = TurnTimings(session_id=self.session.session_id, project_id=self.session.project_id,
                                    turn_id=turn_id)
        self._task = asyncio.create_task(self._run_turn(turn_id, get_text, announce, intent))

    async def _run_turn(
        self, turn_id: str, get_text, announce: bool | str = True, intent: Optional[TurnIntent] = None
    ) -> None:
        timings = self._timings
        text: Optional[str] = None
        with tag(session_id=self.session.session_id, project_id=self.session.project_id, turn_id=turn_id):
            try:
                text = await get_text(turn_id)
                if not text:
                    return
                self._refresh_project()  # pick up outline / grading changes made over REST
                if announce:
                    await self.send(p.TranscriptMessage(turn_id=turn_id, text=announce if isinstance(announce, str) else text))
                await self._generate_and_speak(turn_id, text, intent)
            except asyncio.CancelledError:
                if timings is not None:
                    timings.interrupted = True
                raise
            except Exception as exc:  # report, don't kill the session
                log.exception("turn %s failed", turn_id)
                await self.send(p.ErrorMessage(message=self._explain(exc), turn_id=turn_id,
                                               retry_text=text if text and announce is True else None))
            finally:
                if timings is not None and text:
                    timings.total_ms = _ms(self._turn_start)
                    self.services.usage.record_turn(timings)
        if text:
            await self._send_stats(timings)

    async def _transcribe(self, turn_id: str, audio: bytes, mime_type: str) -> Optional[str]:
        transcript = await self.services.stt.transcribe(audio, mime_type, custom_vocabulary=self._vocabulary() or None)
        if self._timings is not None:
            self._timings.stt_ms = _ms(self._turn_start)
        if not transcript.text:
            await self.send(p.TranscriptMessage(turn_id=turn_id, text=""))
            return None
        return transcript.text

    async def _generate_and_speak(self, turn_id: str, user_text: str, intent: Optional[TurnIntent] = None) -> None:
        idx = self.session.current_slide_index
        slide = self.services.slides.get(self.session.user_id, self.session.project_id, idx)
        prev_slide = self.services.slides.get(self.session.user_id, self.session.project_id, idx - 1) if idx > 0 else None
        next_slide = self.services.slides.get(self.session.user_id, self.session.project_id, idx + 1)
        extra = self._viewed_extra()
        if extra is not None:  # the student has an extra slide open: that is what the tutor sees
            slide_png = self.services.storage.load_bytes(extra.image_key)
        else:
            slide_png = self.services.slides.png(slide) if slide else None
        whiteboard, summary = self._whiteboard_png, self._whiteboard_summary
        self._whiteboard_summary = None  # a summary describes one snapshot; send it once
        timings = self._timings
        self._turn_tts_failed = False

        queue: asyncio.Queue[Optional[SentenceEvent]] = asyncio.Queue()
        done: list[TurnDone] = []
        emitted_any = False

        visit = self.session.pupil  # who answers: the tutor, or the pupil the student is teaching
        student_line = LogLine(turn_id, "Student", user_text, slide_index=idx)
        if visit is None:  # what a pupil gets wrong on purpose has no place in the notes
            self._log.append(student_line)
        deck_outline = self._build_deck_outline()
        self._load_knobs()
        covered = sorted(self._covered_slides)

        if visit is not None:
            events = self.pupil.stream_turn(visit, self.project.title, None if user_text == ARRIVAL else user_text, turn_id)
        else:
            events = self.agent.stream_turn(
                self.project, self.session, user_text, slide_png, whiteboard, summary,
                slide_text=extra.text if extra else (slide.text if slide else None),
                teaching_notes=None if extra else (slide.teaching_notes if slide else None),
                on_screen_extra=extra,
                prev_slide_summary=_one_line(prev_slide),
                next_slide_summary=_one_line(next_slide),
                deck_outline=deck_outline,
                covered_slides=covered,
                turn_id=turn_id,
                elsewhere=self._elsewhere(),
                intent=intent,
            )

        async def produce() -> None:
            nonlocal emitted_any
            try:
                async for event in events:
                    if isinstance(event, SentenceEvent):
                        emitted_any = True
                        if timings is not None and timings.first_sentence_ms is None:
                            timings.first_sentence_ms = _ms(self._turn_start)
                        await self.send(p.SentenceMessage(turn_id=turn_id, seq=event.seq, text=event.text))
                        await queue.put(event)
                    elif isinstance(event, SlideAnnotationEvent):
                        await self.send(p.SlideAnnotationMessage(turn_id=turn_id, annotation=event.annotation))
                    elif isinstance(event, SlideValueEvent):
                        await self.send(p.SlideValueMessage(turn_id=turn_id, id=event.id, to=event.to))
                    elif isinstance(event, SlideChangeEvent):
                        self._covered_slides.add(event.slide_index)
                        self._refresh_project()
                        self._sync_viewing_extra()
                        self._prepare_recap(event.slide_index)
                        await self._send_state()
                    else:
                        done.append(event)
            finally:
                await queue.put(None)

        async def speak() -> None:
            while (sentence := await queue.get()) is not None:
                await self._speak(turn_id, sentence)
                if self.services.settings.speech_batching:
                    break
            else:
                return
            rest: list[SentenceEvent] = []
            while (sentence := await queue.get()) is not None:
                rest.append(sentence)
            if rest:
                await self._speak(turn_id, replace(rest[0], text=" ".join(s.text for s in rest)))

        try:
            await asyncio.gather(produce(), speak())
        except Exception:
            if not emitted_any:
                try:
                    self._log.remove(student_line)
                except ValueError:
                    pass
            raise
        result = done[0].result
        current_idx = self.session.current_slide_index
        self._covered_slides.add(current_idx)
        if timings is not None:
            timings.model_calls = result.model_calls
        if visit is None:
            self._log.append(LogLine(turn_id, "Tutor", result.reply_text, slide_index=current_idx))
        await self.send(
            p.TurnEnd(turn_id=turn_id, mode=self.session.mode, probe_attempts=self.session.probe_attempts,
                      tool_calls=result.tool_calls, assessment=result.assessment)
        )
        self._turns_since_notes += 1
        if self._turns_since_notes >= NOTES_EVERY_TURNS:
            self._take_notes(self.session.active_chapter_id, slide_index=current_idx)

    async def _speak(self, turn_id: str, sentence: SentenceEvent) -> None:
        if not self._speak_replies or self._tts_broken or self._turn_tts_failed:
            return
        try:
            pupil = self.session.pupil is not None
            style = PUPIL_STYLE if pupil else style_for_cadence(sentence.cadence, self.services.settings.tts_style)
            kwargs: dict = {"style": style}
            if pupil or self._voice:
                kwargs["voice"] = PUPIL_VOICE if pupil else self._voice
            async for chunk in self.services.tts.synthesize(sentence.text, **kwargs):
                self._timeline.add_audio(sentence.seq, sentence.text, chunk.duration_ms)
                if self._timings is not None and self._timings.turn_id == turn_id and self._timings.first_audio_ms is None:
                    self._timings.first_audio_ms = _ms(self._turn_start)
                await self.send(
                    p.AudioMessage(turn_id=turn_id, seq=sentence.seq, sample_rate=chunk.sample_rate,
                                   data=base64.b64encode(chunk.pcm).decode("ascii"))
                )
        except Exception as exc:
            log.warning("TTS unavailable: %s", exc)
            if isinstance(exc, SpeechError) and exc.retryable:
                self._turn_tts_failed = True
                first_time, self._tts_pause_told = not self._tts_pause_told, True
                if not first_time:
                    return  # said once per session: the text is on screen either way
                notice = "The voice hit a rate limit, so this reply is text only. It comes back by itself."
            else:
                self._tts_broken = True  # don't retry permanently misconfigured TTS
                notice = f"The voice isn't available, so replies are text only. {_first_sentence(exc)}"
            await self.send(p.ErrorMessage(message=notice))

    # scribe

    def _take_notes(self, chapter_id: Optional[str], slide_index: Optional[int] = None) -> None:
        """Hand the conversation since the last notes to the Scribe (skipped in manual mode)."""
        self._refresh_project()
        self._notes_mode = self.project.notes_mode
        lines = self._log[self._noted_upto:]
        self._noted_upto, self._turns_since_notes = len(self._log), 0
        if self._notes_mode == "manual":
            return
        if not any(line.speaker == "Student" for line in lines):
            return
        target_slide = slide_index if slide_index is not None else self.session.current_slide_index
        transcript = format_transcript((line.speaker, line.text) for line in lines)
        self.services.jobs.dispatch(
            self.session,
            "scribe_notes",
            {"chapter_id": chapter_id, "slide_index": target_slide, "transcript": transcript},
            announce=False,
        )

    def _prepare_recap(self, index: int) -> None:
        """Start writing the recap for the span the student is finishing (once per span, in the background)."""
        if not self._write_recaps:
            return
        found = recap_span(self.project, index)
        if found is None:
            return
        chapter, first, last = found
        if index < max(first, last - RECAP_LEAD_SLIDES):
            return
        key = (chapter.chapter_id, first, last)
        if key in self._recaps_requested or existing_recap(self.project, *key) is not None:
            return
        self._recaps_requested.add(key)
        self.services.jobs.dispatch(self.session, "prepare_recap", {"slide_index": index}, announce=False)

    async def _final_scribe(self) -> Optional[str]:
        """Notes for the last stretch (unless manual mode), then the new rolling summary."""
        project = self.services.state.get_project(self.session.user_id, self.session.project_id)
        self._notes_mode = project.notes_mode
        lines = self._log[self._noted_upto:]
        if project.notes_mode == "auto" and any(line.speaker == "Student" for line in lines):
            job = Job(
                job_id="final_notes",
                kind="scribe_notes",
                session_id=self.session.session_id,
                announce=False,
                payload={
                    "chapter_id": self.session.active_chapter_id,
                    "slide_index": self.session.current_slide_index,
                    "transcript": format_transcript((line.speaker, line.text) for line in lines),
                },
            )
            try:
                await write_notes(job, JobContext(session=self.session, services=self.services))
            except Exception as exc:
                log.warning("final notes failed: %s", exc)
            self._noted_upto = len(self._log)
        project = self.services.state.get_project(self.session.user_id, self.session.project_id)
        project.last_slide_index = self.session.current_slide_index
        return await summarize_session(self.services, project, [(line.speaker, line.text) for line in self._log])

    # helpers

    def _build_deck_outline(self) -> Optional[str]:
        if self._deck_outline is not None:
            return self._deck_outline or None
        slides = self.services.slides.list(self.session.user_id, self.session.project_id)
        if not slides:
            self._deck_outline = ""
            return None
        parts: list[str] = []
        total = 0
        for s in slides:
            snippet = " ".join((s.text or "").split())[:65]
            entry = f"{s.index + 1}: {snippet}" if snippet else f"{s.index + 1}: (visual)"
            if total + len(entry) + 3 > 2400:
                parts.append(f"... ({len(slides)} slides total)")
                break
            parts.append(entry)
            total += len(entry) + 3
        self._deck_outline = " | ".join(parts)
        return self._deck_outline or None

    @staticmethod
    def _explain(exc: Exception) -> str:
        if isinstance(exc, ModelCallError):
            return f"The tutor couldn't answer. {_first_sentence(exc)}"
        if isinstance(exc, SpeechError):
            return f"The recording couldn't be understood. {_first_sentence(exc)}"
        return str(exc) or type(exc).__name__

    async def _send_stats(self, timings: Optional[TurnTimings]) -> None:
        try:
            totals = self.services.usage.session_totals(self.session.session_id)
            last = None
            if timings is not None:
                last = p.TurnStats(turn_id=timings.turn_id, stt_ms=timings.stt_ms,
                                   first_sentence_ms=timings.first_sentence_ms,
                                   first_audio_ms=timings.first_audio_ms, total_ms=timings.total_ms,
                                   model_calls=timings.model_calls)
            await self.send(p.StatsMessage(last_turn=last, **vars(totals)))
        except Exception:  # pragma: no cover - stats are a convenience
            log.debug("could not send stats", exc_info=True)

    def _vocabulary(self) -> list[str]:
        """Key terms of the current chapter, to bias speech recognition toward them."""
        chapter = self.project.chapter_for_slide(self.session.current_slide_index)
        return list(chapter.key_concepts) if chapter else []

    def _refresh_project(self) -> None:
        self.project = self.services.state.get_project(self.session.user_id, self.session.project_id)

    def _viewed_extra(self) -> Optional[ExtraSlide]:
        """The extra slide the student has open, if it still exists."""
        if self.session.viewing_extra_id is None:
            return None
        return next((e for e in self.project.extra_slides if e.extra_id == self.session.viewing_extra_id), None)

    def _sync_viewing_extra(self) -> None:
        """Moving to another slide closes an open extra: it only makes sense on the slide it follows."""
        extra = self._viewed_extra()
        if self.session.viewing_extra_id is not None and (extra is None or extra.after_index != self.session.current_slide_index):
            self.session.viewing_extra_id = None

    async def _cancel_running(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _send_state(self) -> None:
        await self.send(
            p.StateUpdate(mode=self.session.mode, slide_index=self.session.current_slide_index,
                          probe_attempts=self.session.probe_attempts)
        )
