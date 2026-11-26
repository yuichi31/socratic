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
degrades to text instead of stopping.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import uuid
from typing import Awaitable, Callable, Optional

from pydantic import BaseModel

from backend.agents.teacher import SentenceEvent, TeacherAgent, TurnDone
from backend.services import Services
from backend.state.models import ProjectState, SessionState, TutorMode
from backend.voice import protocol as p
from backend.voice.timeline import SpokenTimeline

log = logging.getLogger(__name__)

Send = Callable[[BaseModel], Awaitable[None]]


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

    @classmethod
    def start(cls, services: Services, project_id: str, send: Send, user_id: str = "local") -> "VoiceSession":
        project = services.state.get_project(user_id, project_id)
        session = services.state.start_session(user_id, project_id)
        return cls(services, project, session, send)

    # inbound

    async def on_utterance(self, audio: bytes, mime_type: str) -> None:
        await self._begin_turn(lambda turn_id: self._transcribe(turn_id, audio, mime_type))

    async def on_text(self, text: str) -> None:
        async def given(turn_id: str) -> str:
            return text

        await self._begin_turn(given)

    async def on_interrupt(self, turn_id: str, spoken_ms: float) -> None:
        if turn_id != self._turn_id:
            return  # stale: a newer turn already started
        await self._cancel_running()
        heard = self._timeline.heard_text(spoken_ms)
        try:
            self.services.state.record_interruption(self.session, turn_id, heard)
        except KeyError:
            pass  # cut off before the tutor said anything
        await self.send(p.Interrupted(turn_id=turn_id, heard_text=heard))
        await self._send_state()

    async def on_slide(self, index: int) -> None:
        if self.project.total_slides and index >= self.project.total_slides:
            await self.send(p.ErrorMessage(message=f"slide {index} is out of range"))
            return
        self.session.current_slide_index = index
        chapter = self.project.chapter_for_slide(index)
        self.session.active_chapter_id = chapter.chapter_id if chapter else None
        await self._send_state()

    async def on_whiteboard(self, png: bytes, summary: Optional[str]) -> None:
        """Store the latest sketch; it goes to the model with the next turn."""
        self._whiteboard_png, self._whiteboard_summary = png, summary

    async def on_mode(self, mode: TutorMode) -> None:
        self.session.mode = mode
        if mode != TutorMode.SOCRATIC_PROBE:
            self.session.probe_attempts = 0
        if mode != TutorMode.ASSIGNMENT_DEBRIEF:
            self.session.debrief_assignment_id = None
        await self._send_state()

    async def on_debrief(self, assignment_id: str) -> None:
        """Switch to ASSIGNMENT_DEBRIEF for a graded assignment and let the tutor open the debrief."""
        self._refresh_project()
        assignment = self.project.assignment(assignment_id)
        if assignment is None or assignment.status != "graded":
            await self.send(p.ErrorMessage(message="That assignment hasn't been graded yet."))
            return
        await self.on_mode(TutorMode.ASSIGNMENT_DEBRIEF)
        self.session.debrief_assignment_id = assignment_id
        score = round((assignment.score or 0) * 100)
        note = f'[I just submitted "{assignment.title}" and scored {score}%. Please go through my mistakes with me.]'

        async def system_note(turn_id: str) -> str:
            return note

        await self._begin_turn(system_note, announce=False)

    async def close(self) -> None:
        await self._cancel_running()
        # Phase 3's Scribe will write a real summary here; until then keep the existing one.
        project = self.services.state.get_project(self.session.user_id, self.session.project_id)
        self.services.state.close_session(self.session, project.rolling_summary)

    # turn pipeline

    async def _begin_turn(self, get_text: Callable[[str], Awaitable[Optional[str]]], announce: bool = True) -> None:
        """Start a turn as a background task. ``announce=False`` skips echoing the
        user text as a transcript line (for turns the app starts, like a debrief)."""
        if self._task and not self._task.done():
            # The student spoke without the browser sending an interrupt (e.g. the
            # tutor hadn't started speaking yet). Assume they heard what was played.
            await self.on_interrupt(self._turn_id or "", self._timeline.total_ms)
        turn_id = f"turn_{uuid.uuid4().hex[:10]}"
        self._turn_id, self._timeline = turn_id, SpokenTimeline()
        self._task = asyncio.create_task(self._run_turn(turn_id, get_text, announce))

    async def _run_turn(self, turn_id: str, get_text, announce: bool = True) -> None:
        try:
            text = await get_text(turn_id)
            if not text:
                return
            self._refresh_project()  # pick up outline / grading changes made over REST
            if announce:
                await self.send(p.TranscriptMessage(turn_id=turn_id, text=text))
            await self._generate_and_speak(turn_id, text)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # report, don't kill the session
            log.exception("turn %s failed", turn_id)
            await self.send(p.ErrorMessage(message=str(exc), turn_id=turn_id))

    async def _transcribe(self, turn_id: str, audio: bytes, mime_type: str) -> Optional[str]:
        transcript = await self.services.stt.transcribe(audio, mime_type, custom_vocabulary=self._vocabulary() or None)
        if not transcript.text:
            await self.send(p.TranscriptMessage(turn_id=turn_id, text=""))
            return None
        return transcript.text

    async def _generate_and_speak(self, turn_id: str, user_text: str) -> None:
        slide = self.services.slides.get(self.session.user_id, self.session.project_id, self.session.current_slide_index)
        slide_png = self.services.slides.png(slide) if slide else None
        whiteboard, summary = self._whiteboard_png, self._whiteboard_summary
        self._whiteboard_summary = None  # a summary describes one snapshot; send it once

        queue: asyncio.Queue[Optional[SentenceEvent]] = asyncio.Queue()
        done: list[TurnDone] = []

        async def produce() -> None:
            try:
                async for event in self.agent.stream_turn(
                    self.project, self.session, user_text, slide_png, whiteboard, summary,
                    slide_text=slide.text if slide else None, turn_id=turn_id,
                ):
                    if isinstance(event, SentenceEvent):
                        await self.send(p.SentenceMessage(turn_id=turn_id, seq=event.seq, text=event.text))
                        await queue.put(event)
                    else:
                        done.append(event)
            finally:
                await queue.put(None)

        async def speak() -> None:
            while (sentence := await queue.get()) is not None:
                await self._speak(turn_id, sentence)

        await asyncio.gather(produce(), speak())
        result = done[0].result
        await self.send(
            p.TurnEnd(turn_id=turn_id, mode=self.session.mode, probe_attempts=self.session.probe_attempts,
                      tool_calls=result.tool_calls)
        )

    async def _speak(self, turn_id: str, sentence: SentenceEvent) -> None:
        if self._tts_broken:
            return
        try:
            async for chunk in self.services.tts.synthesize(sentence.text):
                self._timeline.add_audio(sentence.seq, sentence.text, chunk.duration_ms)
                await self.send(
                    p.AudioMessage(turn_id=turn_id, seq=sentence.seq, sample_rate=chunk.sample_rate,
                                   data=base64.b64encode(chunk.pcm).decode("ascii"))
                )
        except Exception as exc:
            self._tts_broken = True  # don't retry every sentence; text keeps flowing
            log.warning("TTS unavailable: %s", exc)
            await self.send(p.ErrorMessage(message=f"Speech output unavailable, showing text only: {exc}", turn_id=turn_id))

    def _vocabulary(self) -> list[str]:
        """Key terms of the current chapter, to bias speech recognition toward them."""
        chapter = self.project.chapter_for_slide(self.session.current_slide_index)
        return list(chapter.key_concepts) if chapter else []

    def _refresh_project(self) -> None:
        self.project = self.services.state.get_project(self.session.user_id, self.session.project_id)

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
