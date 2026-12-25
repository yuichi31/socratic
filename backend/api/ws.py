"""WebSocket transport for VoiceSession: parse, dispatch, serialise.

One connection = one study session. Opening it starts a SessionState;
closing it (or disconnecting) closes the session and persists the slide
position. All protocol types live in ``backend.voice.protocol``.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, ValidationError

from backend.api.projects import USER_ID
from backend.state.manager import ProjectNotFound
from backend.voice import protocol as p
from backend.voice.session import VoiceSession

router = APIRouter()
log = logging.getLogger(__name__)
MAX_WS_MESSAGE_CHARS = 20 * 1024 * 1024


@router.websocket("/api/session")
async def session_socket(websocket: WebSocket, project_id: str) -> None:
    await websocket.accept()
    lock = asyncio.Lock()  # the turn task and this loop both send

    async def send(message: BaseModel) -> None:
        async with lock:
            await websocket.send_text(message.model_dump_json())

    try:
        voice = VoiceSession.start(websocket.app.state.services, project_id, send, USER_ID)
    except ProjectNotFound:
        await send(p.ErrorMessage(message=f"no project {project_id!r}", fatal=True))
        await websocket.close(code=4404)
        return

    s, project = voice.session, voice.project
    warm = asyncio.create_task(voice.warm_up())
    await send(
        p.SessionInfo(session_id=s.session_id, project_id=project.project_id, title=project.title,
                      total_slides=project.total_slides, slide_index=s.current_slide_index, mode=s.mode,
                      voice=voice.services.settings.tts_voice, notes_mode=project.notes_mode)
    )
    try:
        while True:
            raw = await websocket.receive_text()
            if len(raw) > MAX_WS_MESSAGE_CHARS:
                await send(p.ErrorMessage(message="message too large"))
                continue
            try:
                message = p.CLIENT_MESSAGES.validate_json(raw)
                await dispatch(voice, message)
            except (ValidationError, binascii.Error, ValueError) as exc:
                await send(p.ErrorMessage(message=f"bad message: {exc}"))
    except WebSocketDisconnect:
        pass
    finally:
        warm.cancel()
        await voice.close()


async def dispatch(voice: VoiceSession, message) -> None:
    if isinstance(message, p.Utterance):
        await voice.on_utterance(base64.b64decode(message.data, validate=True), message.mime_type)
    elif isinstance(message, p.UserText):
        await voice.on_text(message.text)
    elif isinstance(message, p.Interrupt):
        await voice.on_interrupt(message.turn_id, message.spoken_ms)
    elif isinstance(message, p.SetSlide):
        await voice.on_slide(message.index, narrate=message.narrate)
    elif isinstance(message, p.StartLecture):
        await voice.on_start_lecture()
    elif isinstance(message, p.SetVoice):
        await voice.on_voice(message.voice)
    elif isinstance(message, p.SetPreferences):
        await voice.on_preferences(auto_flip=message.auto_flip, notes_mode=message.notes_mode, speak=message.speak,
                                   recaps=message.recaps, style=message.style)
    elif isinstance(message, p.Help):
        await voice.on_help(message.kind)
    elif isinstance(message, p.Explored):
        await voice.on_explored(message.slide_index, message.values, message.reading)
    elif isinstance(message, p.Guess):
        await voice.on_guess(message.slide_index, message.close, message.summary)
    elif isinstance(message, p.CallPupil):
        await voice.on_pupil(message.do)
    elif isinstance(message, p.Whiteboard):
        await voice.on_whiteboard(base64.b64decode(message.png, validate=True), message.summary)
    elif isinstance(message, p.SetMode):
        await voice.on_mode(message.mode)
    elif isinstance(message, p.Debrief):
        await voice.on_debrief(message.assignment_id)
    elif isinstance(message, p.DiagramRendered):
        png = base64.b64decode(message.png, validate=True) if message.png else None
        await voice.on_diagram_rendered(message.job_id, message.attempt, png, message.error)
    elif isinstance(message, p.ViewExtra):
        await voice.on_view_extra(message.extra_id)
    else:  # pragma: no cover - the union is exhaustive
        raise ValueError(f"unhandled message {message!r}")
