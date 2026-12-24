"""Teacher tools: three synchronous state tools and two async (dispatched) tools.

Sync tools change state inline and return an acknowledgement, never a job_id.
Async tools register a job and return ``{"status": "dispatched", "job_id": ...}``
at once so the Teacher keeps talking.

``record_turn_assessment`` is listed here for completeness, but the
TeacherAgent handles it itself because it drives the anti-loop state machine.
"""

from __future__ import annotations

import re
import uuid
from typing import Callable, Literal, Optional

from pydantic import BaseModel, Field, ValidationError

from backend.authoring.extras import MIN_EXTRA_REQUEST_CHARS
from backend.curriculum.progress import (
    apply_calibration,
    record_misconception,
    resolve_misconception,
    set_chapter_depth,
)
from backend.jobs.registry import JobRegistry
from backend.llm.schemas import ToolCallPart, ToolDefinition
from backend.state.manager import StateManager
from backend.state.models import AnnotationColor, AnnotationKind, ProjectState, SessionState, SlideAnnotation

ASSESS = "record_turn_assessment"
CALIBRATE = "set_calibration"
MOVE_VALUE = "move_slide_value"  # offered only when the slide on screen has something to move
SYNC_TOOLS = frozenset({
    ASSESS,
    CALIBRATE,
    "log_misconception",
    "resolve_misconception",
    "update_syllabus_depth",
    "annotate_slide",
    "go_to_slide",
    MOVE_VALUE,
})
SHOWING_TOOLS = frozenset({"annotate_slide", MOVE_VALUE, "log_misconception", "resolve_misconception"})  # their result changes nothing the tutor would say
MAKE_SLIDE = "make_slide"
ASYNC_TOOLS = frozenset({"draw_diagram", "fact_check_slide", MAKE_SLIDE})


class RecordTurnAssessment(BaseModel):
    assessment: Literal["correct", "partial", "incorrect", "no_idea", "not_an_answer"] = Field(
        description="not_an_answer: they asked you something, asked to see something or changed the subject, instead of answering",
    )
    reason: str = ""
    misconception: str = Field(
        default="",
        description="only when the answer is incorrect: the specific wrong belief it shows, in one sentence, stated as "
        "the belief itself ('The price stays fixed because the payments do'), not 'the student thinks...'; "
        "otherwise empty",
    )
    concept: str = Field(default="", description="optional key concept name being assessed")


class LogMisconception(BaseModel):
    chapter_id: Optional[str] = None
    concept: str = Field(min_length=1)
    description: str = Field(min_length=1)


class ResolveMisconception(BaseModel):
    misconception_id: str = Field(min_length=1, description="id (e.g. misc_01) or concept name to mark resolved")


class UpdateSyllabusDepth(BaseModel):
    chapter_id: str
    depth: Literal["intuition", "implementation", "math"]


class SetCalibration(BaseModel):
    target_depth: Literal["intuition", "implementation", "math"]
    baseline: str = Field(default="", description="what the student already knows, in a sentence")


class AnnotateSlide(BaseModel):
    kind: AnnotationKind
    target: str = Field(default="", description="the part to mark, named exactly as your notes list it. Preferred: its place is then exact, "
                        "and no coordinates are needed")
    x: Optional[float] = Field(default=None, ge=0, le=1000, description="without a target: normalized 0..1000 horizontal center or start coordinate")
    y: Optional[float] = Field(default=None, ge=0, le=1000, description="without a target: normalized 0..1000 vertical center or start coordinate")
    x2: Optional[float] = Field(default=None, ge=0, le=1000, description="width/end X in 0..1000 coords (box/highlight/arrow)")
    y2: Optional[float] = Field(default=None, ge=0, le=1000, description="height/end Y in 0..1000 coords (box/highlight/arrow)")
    label: str = Field(default="", description="short 1-5 word callout label")
    color: AnnotationColor = "red"
    clear_previous: bool = False


class GoToSlide(BaseModel):
    slide_index: int = Field(ge=0, description="0-based slide index to navigate to")
    reason: str = Field(default="", description="short reason for moving slides")


class MoveSlideValue(BaseModel):
    id: str = Field(min_length=1, description="the value's id, as listed in the context")
    to: float = Field(description="its new value")


class DrawDiagram(BaseModel):
    intent: str = Field(min_length=1)
    format: Literal["mermaid", "svg"] = "mermaid"


class FactCheckSlide(BaseModel):
    slide_index: int = Field(ge=0, description="0-based slide_index as given in the context")
    claim: str = Field(min_length=1)


class MakeSlide(BaseModel):
    request: str = Field(min_length=MIN_EXTRA_REQUEST_CHARS, description="what the new slide should show, in the student's words")
    after_slide: Optional[int] = Field(
        default=None, ge=0,
        description="0-based slide_index the new slide follows; default is the current slide",
    )


ARG_MODELS: dict[str, type[BaseModel]] = {
    ASSESS: RecordTurnAssessment,
    "log_misconception": LogMisconception,
    "resolve_misconception": ResolveMisconception,
    "update_syllabus_depth": UpdateSyllabusDepth,
    CALIBRATE: SetCalibration,
    "annotate_slide": AnnotateSlide,
    "go_to_slide": GoToSlide,
    MOVE_VALUE: MoveSlideValue,
    "draw_diagram": DrawDiagram,
    "fact_check_slide": FactCheckSlide,
    MAKE_SLIDE: MakeSlide,
}

_DESCRIPTIONS = {
    ASSESS: "Classify the student's latest answer to your last question. Call this before replying. "
    "If the answer is incorrect because of a specific wrong belief, state it in misconception.",
    "log_misconception": "Record a specific misconception the student showed, so it is reviewed later.",
    "resolve_misconception": "Mark a previously logged misconception as resolved once the student demonstrates understanding.",
    "update_syllabus_depth": "Set the target depth for a chapter when the student asks for more or less depth.",
    CALIBRATE: "Record the student's target depth for the whole deck and what they already know. "
    "Call once calibration is done.",
    "annotate_slide": "Draw a visual Zoom-style annotation directly over the current slide (circle, box, highlight, arrow, callout, or spotlight): name the part as `target`, or give 0..1000 coordinates.",
    "go_to_slide": "Move the student's slide viewer to a specific 0-based slide_index when advancing your lecture or referencing another slide.",
    MOVE_VALUE: "Move a quantity on the slide's figure while the student watches: the curve, bars or numbers follow. "
    "Say what to watch for in the same reply, before what it shows.",
    "draw_diagram": "Start drawing a diagram in the background. Returns immediately; keep talking.",
    "fact_check_slide": "Start a background fact-check of a claim on a slide that may be outdated or wrong. "
    "Returns immediately; keep talking.",
    MAKE_SLIDE: "Make an extra slide in the background (about a minute) when the student asks to see something "
    "the deck doesn't show, e.g. another worked example. Returns immediately; keep talking.",
}


def _schema(model: type[BaseModel]) -> dict:
    schema = model.model_json_schema()
    schema.pop("title", None)
    for prop in schema.get("properties", {}).values():
        prop.pop("title", None)
        # Optional[str] renders as anyOf; flatten to the plain type for portability.
        if "anyOf" in prop:
            types_ = [s for s in prop.pop("anyOf") if s.get("type") != "null"]
            if len(types_) == 1:
                prop.update(types_[0])
            prop.pop("default", None)
    return schema


TOOL_DEFINITIONS: list[ToolDefinition] = [
    ToolDefinition(name=name, description=_DESCRIPTIONS[name], parameters=_schema(model))
    for name, model in ARG_MODELS.items()
]


def tool_definitions(exclude: frozenset[str] = frozenset()) -> list[ToolDefinition]:
    return [t for t in TOOL_DEFINITIONS if t.name not in exclude]


_WRITTEN_CALL = re.compile(r"\[(\w+)((?:[\s,]+\w+\s*=\s*(?:\"[^\"]*\"|[^\s\],]+))+)\s*\]")
_WRITTEN_ARG = re.compile(r"(\w+)\s*=\s*(?:\"([^\"]*)\"|([^\s\],]+))")


def written_calls(text: str) -> tuple[str, list[ToolCallPart]]:
    """``[annotate_slide kind="box" target="Fair price"]`` in the text of a reply: the text without it, and the calls."""
    calls: list[ToolCallPart] = []

    def take(match: re.Match[str]) -> str:
        if match[1] not in ARG_MODELS:
            return match[0]
        arguments = {name: quoted or (float(bare) if re.fullmatch(r"-?\d+(\.\d+)?", bare) else bare) for name, quoted, bare in _WRITTEN_ARG.findall(match[2])}
        calls.append(ToolCallPart(id=f"written_{uuid.uuid4().hex[:8]}", name=match[1], arguments=arguments))
        return ""

    return " ".join(_WRITTEN_CALL.sub(take, text).split()), calls


def parse_args(call: ToolCallPart) -> BaseModel:
    model = ARG_MODELS.get(call.name)
    if model is None:
        raise KeyError(call.name)
    return model.model_validate(call.arguments)


class ToolExecutor:
    def __init__(self, jobs: JobRegistry, state_manager: Optional[StateManager] = None) -> None:
        self.jobs = jobs
        self.state_manager = state_manager

    def execute(self, call: ToolCallPart, project: ProjectState, session: SessionState) -> dict:
        if call.name not in ARG_MODELS or call.name == ASSESS:
            return {"status": "error", "error": f"unknown tool {call.name!r}"}
        try:
            args = parse_args(call)
        except ValidationError as exc:
            return {"status": "error", "error": exc.errors(include_url=False, include_context=False)}

        if call.name in ASYNC_TOOLS:
            if isinstance(args, MakeSlide):
                after = session.current_slide_index if args.after_slide is None else args.after_slide
                if project.total_slides and after >= project.total_slides:
                    return {"status": "error", "error": f"slide {after} is out of range"}
                payload = {"request": args.request.strip(), "after_slide": after}
            else:
                payload = args.model_dump()
                payload.setdefault("slide_index", session.current_slide_index)  # where the student was looking
            job = self.jobs.dispatch(session, call.name, payload)
            return {"status": "dispatched", "job_id": job.job_id}
        if isinstance(args, AnnotateSlide):
            if args.x is None or args.y is None:
                return {"status": "error", "error": "that isn't one of the parts in your notes: name one of those, or give x and y"}
            ann = SlideAnnotation(
                annotation_id=f"ann_{uuid.uuid4().hex[:8]}",
                slide_index=session.current_slide_index,
                kind=args.kind,
                x=args.x,
                y=args.y,
                x2=args.x2,
                y2=args.y2,
                label=args.label.strip()[:48],
                color=args.color,
                clear_previous=args.clear_previous,
            )
            return {"status": "annotated", "annotation": ann.model_dump()}
        if isinstance(args, MoveSlideValue):
            knob = next((k for k in session.slide_knobs if k.id == args.id), None)
            if knob is None:
                return {"status": "error", "error": f"nothing called {args.id!r} can be moved on this slide"}
            knob.value = max(knob.min, min(knob.max, args.to))
            return {"status": "moved", "id": knob.id, "to": knob.value}
        if isinstance(args, GoToSlide):
            if project.total_slides and args.slide_index >= project.total_slides:
                return {"status": "error", "error": f"slide {args.slide_index} is out of range"}
            session.current_slide_index = args.slide_index
            chapter = project.chapter_for_slide(args.slide_index)
            session.active_chapter_id = chapter.chapter_id if chapter else None
            def _move(p: ProjectState) -> dict:
                p.last_slide_index = args.slide_index
                return {"status": "moved", "slide_index": args.slide_index, "reason": args.reason.strip()[:120]}
            return self.apply(project, _move)
        if isinstance(args, LogMisconception):
            chapter_id = args.chapter_id or session.active_chapter_id
            return self.apply(
                project,
                lambda p: record_misconception(p, chapter_id, args.concept, args.description, session.current_slide_index),
            )
        if isinstance(args, ResolveMisconception):
            return self.apply(project, lambda p: resolve_misconception(p, args.misconception_id, True))
        if isinstance(args, UpdateSyllabusDepth):
            return self.apply(project, lambda p: set_chapter_depth(p, args.chapter_id, args.depth))
        if isinstance(args, SetCalibration):
            return self.apply(project, lambda p: apply_calibration(p, args.target_depth, args.baseline))
        raise AssertionError(call.name)  # pragma: no cover

    def apply(self, project: ProjectState, change: Callable[[ProjectState], dict]) -> dict:
        """Apply a progress rule to the stored project (so concurrent writers aren't
        overwritten), then refresh the in-memory copy the turn is using."""
        if self.state_manager is None:
            return change(project)
        fresh, outcome = self.state_manager.update_project(project.user_id, project.project_id, change)
        for name in ProjectState.model_fields:
            setattr(project, name, getattr(fresh, name))
        return outcome
