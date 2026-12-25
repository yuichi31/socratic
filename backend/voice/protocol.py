"""WebSocket message contract between browser and server (JSON text frames).

This file is the source of truth; ``frontend/src/protocol.ts`` mirrors it and
``tests/test_protocol_sync.py`` checks that every type name matches. Binary
payloads (audio, PNG) are base64 strings.

Turn flow:
  client  utterance | text
  server  transcript -> sentence(seq 0) -> audio(seq 0)... -> sentence(seq 1) -> ... -> turn_end
  client  help {kind: hint | explain}      (instead of answering: runs a turn, never assessed as an answer)
  client  interrupt {turn_id, spoken_ms}   (student spoke over the tutor)
  server  interrupted {turn_id, heard_text}
  server  stats                              (after each turn: session cost, last turn's latency)

Background jobs (any time):
  server  job {job_id, kind, status}          (dispatched / completed / failed / cancelled)
  server  diagram_render {job_id, attempt, format, source}
  client  diagram_rendered {job_id, attempt, png | error}   (the browser drew it; PNG for the vision check)
  server  diagram {...}                       (passed the check: pin it on the whiteboard)

Extra slides (any time):
  server  extra_slide {extra_id, after_index, title}   (made in the background: open it)
  client  view_extra {extra_id | null}                 (the student opened or closed an extra slide)

Live slides (any time):
  client  explored {slide_index, values, reading}      (the student moved a value; the tutor hears of it next turn)
  client  guess {slide_index, close, summary}          (they drew a curve before seeing it: runs a turn about it)
  server  slide_value {turn_id, id, to}                (the tutor moved a value)

Swapped seats (agents/pupil.py): the student teaches, turns run as usual with the pupil speaking instead of the tutor
  client  pupil {do: call | quiz | leave}
  server  pupil {status: here | writing | marked | gone, name, concept, paper}
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, TypeAdapter

from backend.agents.pupil import PupilPaper
from backend.state.models import Assessment, HelpKind, NotesMode, SlideAnnotation, TutorMode, TutorStyle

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
    narrate: bool = False


class StartLecture(BaseModel):
    type: Literal["start_lecture"] = "start_lecture"


class SetVoice(BaseModel):
    type: Literal["voice"] = "voice"
    voice: str


class SetPreferences(BaseModel):
    """The student's settings that the server acts on. Every field is optional: only what is sent changes."""

    type: Literal["preferences"] = "preferences"
    auto_flip: Optional[bool] = None
    notes_mode: Optional[NotesMode] = None
    speak: Optional[bool] = None  # False: replies arrive as text only, with no speech calls
    recaps: Optional[bool] = None  # False: don't write recap quizzes in the background
    style: Optional[TutorStyle] = None


class Help(BaseModel):
    """The student asks for a hint on the open question, or for the answer to be explained."""

    type: Literal["help"] = "help"
    kind: HelpKind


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


class ViewExtra(BaseModel):
    """The extra slide the student has open (``extra_id``), or None when they are back on the deck."""

    type: Literal["view_extra"] = "view_extra"
    extra_id: Optional[str] = None


class Explored(BaseModel):
    """The student moved something on a live slide. ``reading`` is what the figure says now, in its own labels."""

    type: Literal["explored"] = "explored"
    slide_index: int = Field(ge=0)
    values: dict[str, float]
    reading: str = Field(default="", max_length=400)


class Guess(BaseModel):
    """The student drew a curve before seeing it: how close it was (0 to 1), and the two lines compared in words."""

    type: Literal["guess"] = "guess"
    slide_index: int = Field(ge=0)
    close: float = Field(ge=0, le=1)
    summary: str = Field(min_length=1, max_length=900)


class CallPupil(BaseModel):
    """Swap seats, give the pupil its quiz, or swap back."""

    type: Literal["pupil"] = "pupil"
    do: Literal["call", "quiz", "leave"]


class DiagramRendered(BaseModel):
    """The browser's rendering of a ``diagram_render`` request: a PNG, or why it failed."""

    type: Literal["diagram_rendered"] = "diagram_rendered"
    job_id: str
    attempt: int = Field(ge=1)
    png: Optional[str] = None  # base64 PNG
    error: Optional[str] = None


ClientMessage = Annotated[
    Union[
        Utterance, UserText, Interrupt, SetSlide, StartLecture, SetVoice, SetPreferences,
        Whiteboard, SetMode, Debrief, DiagramRendered, ViewExtra, Help, Explored, Guess,
        CallPupil,
    ],
    Field(discriminator="type"),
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
    voice: str = "Orus"
    notes_mode: NotesMode = "auto"
    auto_flip: bool = False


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
    # How the student's answer was judged, when this turn answered a question (else None).
    assessment: Optional[Assessment] = None


class Interrupted(BaseModel):
    type: Literal["interrupted"] = "interrupted"
    turn_id: str
    heard_text: str


class ErrorMessage(BaseModel):
    type: Literal["error"] = "error"
    message: str
    turn_id: Optional[str] = None
    fatal: bool = False
    retry_text: Optional[str] = None  # what the student said, when the turn can simply be sent again


class JobUpdate(BaseModel):
    type: Literal["job"] = "job"
    job_id: str
    kind: str  # draw_diagram | fact_check_slide | scribe_notes
    status: Literal["dispatched", "completed", "failed", "cancelled"]
    summary: Optional[str] = None
    error: Optional[str] = None


class DiagramRender(BaseModel):
    """Ask the browser to render a diagram and send back a PNG (``diagram_rendered``)."""

    type: Literal["diagram_render"] = "diagram_render"
    job_id: str
    attempt: int
    format: Literal["mermaid", "svg"]
    source: str


class DiagramReady(BaseModel):
    """A diagram that passed the vision check: pin it on the whiteboard."""

    type: Literal["diagram"] = "diagram"
    job_id: str
    attempt: int
    diagram_id: str
    slide_index: int
    format: Literal["mermaid", "svg"]
    source: str
    title: str
    caption: str = ""


class SlideAnnotationMessage(BaseModel):
    """A visual annotation drawn directly on top of the slide by the professor."""

    type: Literal["slide_annotation"] = "slide_annotation"
    turn_id: str
    annotation: SlideAnnotation


class SlideValueMessage(BaseModel):
    """The tutor moved a quantity on the live slide."""

    type: Literal["slide_value"] = "slide_value"
    turn_id: str
    id: str
    to: float


class PupilUpdate(BaseModel):
    """The pupil sat down (``here``), is sitting its quiz (``writing``), got it back (``marked``) or left (``gone``)."""

    type: Literal["pupil"] = "pupil"
    status: Literal["here", "writing", "marked", "gone"]
    name: str
    concept: str
    paper: Optional[PupilPaper] = None


class ExtraSlideReady(BaseModel):
    """An extra slide was made after deck slide ``after_index`` (0-based): the browser can open it."""

    type: Literal["extra_slide"] = "extra_slide"
    extra_id: str
    after_index: int = Field(ge=0)
    title: str


class TurnStats(BaseModel):
    turn_id: str
    stt_ms: Optional[float] = None
    first_sentence_ms: Optional[float] = None  # utterance received -> first tutor sentence
    first_audio_ms: Optional[float] = None  # utterance received -> first audio sent
    total_ms: Optional[float] = None
    model_calls: int = 0


class StatsMessage(BaseModel):
    """Running totals for this session, sent after every turn."""

    type: Literal["stats"] = "stats"
    cost_usd: float
    calls: int
    failed_calls: int
    input_tokens: int
    output_tokens: int
    thinking_tokens: int
    search_queries: int
    unpriced_calls: int
    by_role: dict[str, float] = Field(default_factory=dict)
    last_turn: Optional[TurnStats] = None


ServerMessage = Union[
    SessionInfo, StateUpdate, TranscriptMessage, SentenceMessage, AudioMessage, TurnEnd, Interrupted, ErrorMessage,
    JobUpdate, DiagramRender, DiagramReady, SlideAnnotationMessage, StatsMessage, ExtraSlideReady, SlideValueMessage,
    PupilUpdate,
]

CLIENT_TYPES = (
    "utterance", "text", "interrupt", "slide", "start_lecture", "voice", "preferences",
    "whiteboard", "mode", "debrief", "diagram_rendered", "view_extra", "help", "explored", "guess", "pupil",
)
SERVER_TYPES = (
    "session", "state", "transcript", "sentence", "audio", "turn_end", "interrupted", "error",
    "job", "diagram_render", "diagram", "slide_annotation", "stats", "extra_slide", "slide_value", "pupil",
)
