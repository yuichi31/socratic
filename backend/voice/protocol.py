"""WebSocket message contract between browser and server (JSON text frames).

This file is the source of truth; ``frontend/src/protocol.ts`` mirrors it and
``tests/test_protocol_sync.py`` checks that every type name matches. Binary
payloads (audio, PNG) are base64 strings.

Turn flow:
  client  utterance | text
  server  transcript -> sentence(seq 0) -> audio(seq 0)... -> sentence(seq 1) -> ... -> turn_end
  client  interrupt {turn_id, spoken_ms}   (student spoke over the tutor)
  server  interrupted {turn_id, heard_text}
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, TypeAdapter

from backend.state.models import TutorMode

# client -> server


class Utterance(BaseModel):
    type: Literal["utterance"] = "utterance"
    mime_type: str = "audio/wav"
    data: str  # base64 audio of one finished utterance


class UserText(BaseModel):
    type: Literal["text"] = "text"
    text: str = Field(min_length=1)


class Interrupt(BaseModel):
    type: Literal["interrupt"] = "interrupt"
    turn_id: str
    spoken_ms: float = Field(ge=0)  # audio of this turn actually played so far


class SetSlide(BaseModel):
    type: Literal["slide"] = "slide"
    index: int = Field(ge=0)


class Whiteboard(BaseModel):
    type: Literal["whiteboard"] = "whiteboard"
    png: str  # base64 PNG snapshot of the canvas
    summary: Optional[str] = None


class SetMode(BaseModel):
    type: Literal["mode"] = "mode"
    mode: TutorMode


class Debrief(BaseModel):
    """Start talking through a graded assignment's mistakes (ASSIGNMENT_DEBRIEF)."""

    type: Literal["debrief"] = "debrief"
    assignment_id: str


ClientMessage = Annotated[
    Union[Utterance, UserText, Interrupt, SetSlide, Whiteboard, SetMode, Debrief], Field(discriminator="type")
]
CLIENT_MESSAGES = TypeAdapter(ClientMessage)

# server -> client


class SessionInfo(BaseModel):
    type: Literal["session"] = "session"
    session_id: str
    project_id: str
    title: str
    total_slides: int
    slide_index: int
    mode: TutorMode


class StateUpdate(BaseModel):
    type: Literal["state"] = "state"
    mode: TutorMode
    slide_index: int
    probe_attempts: int


class TranscriptMessage(BaseModel):
    type: Literal["transcript"] = "transcript"
    turn_id: str
    text: str


class SentenceMessage(BaseModel):
    type: Literal["sentence"] = "sentence"
    turn_id: str
    seq: int
    text: str


class AudioMessage(BaseModel):
    type: Literal["audio"] = "audio"
    turn_id: str
    seq: int
    sample_rate: int
    data: str  # base64 s16le mono PCM


class TurnEnd(BaseModel):
    type: Literal["turn_end"] = "turn_end"
    turn_id: str
    mode: TutorMode
    probe_attempts: int
    tool_calls: list[str] = Field(default_factory=list)


class Interrupted(BaseModel):
    type: Literal["interrupted"] = "interrupted"
    turn_id: str
    heard_text: str


class ErrorMessage(BaseModel):
    type: Literal["error"] = "error"
    message: str
    turn_id: Optional[str] = None
    fatal: bool = False


ServerMessage = Union[
    SessionInfo, StateUpdate, TranscriptMessage, SentenceMessage, AudioMessage, TurnEnd, Interrupted, ErrorMessage
]

CLIENT_TYPES = ("utterance", "text", "interrupt", "slide", "whiteboard", "mode", "debrief")
SERVER_TYPES = ("session", "state", "transcript", "sentence", "audio", "turn_end", "interrupted", "error")
