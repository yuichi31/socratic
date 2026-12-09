"""Teacher tools: three synchronous state tools and two async (dispatched) tools.

Sync tools change state inline and return an acknowledgement, never a job_id.
Async tools register a job and return ``{"status": "dispatched", "job_id": ...}``
at once so the Teacher keeps talking.

``record_turn_assessment`` is listed here for completeness, but the
TeacherAgent handles it itself because it drives the anti-loop state machine.
"""

from __future__ import annotations

from typing import Callable, Literal, Optional

from pydantic import BaseModel, Field, ValidationError

from backend.jobs.registry import JobRegistry
from backend.llm.schemas import ToolCallPart, ToolDefinition
from backend.state.manager import StateManager
from backend.curriculum.progress import apply_calibration, record_misconception, set_chapter_depth
from backend.state.models import ProjectState, SessionState

ASSESS = "record_turn_assessment"
CALIBRATE = "set_calibration"
SYNC_TOOLS = frozenset({ASSESS, CALIBRATE, "log_misconception", "update_syllabus_depth"})
ASYNC_TOOLS = frozenset({"draw_diagram", "fact_check_slide"})


class RecordTurnAssessment(BaseModel):
    assessment: Literal["correct", "partial", "incorrect", "no_idea"]
    reason: str = ""
    misconception: str = Field(
        default="",
        description="only when the answer is incorrect: the specific wrong belief it shows, in one sentence; "
        "otherwise empty",
    )


class LogMisconception(BaseModel):
    chapter_id: Optional[str] = None
    concept: str = Field(min_length=1)
    description: str = Field(min_length=1)


class UpdateSyllabusDepth(BaseModel):
    chapter_id: str
    depth: Literal["intuition", "implementation", "math"]


class SetCalibration(BaseModel):
    target_depth: Literal["intuition", "implementation", "math"]
    baseline: str = Field(default="", description="what the student already knows, in a sentence")


class DrawDiagram(BaseModel):
    intent: str = Field(min_length=1)
    format: Literal["mermaid", "svg"] = "mermaid"


class FactCheckSlide(BaseModel):
    slide_index: int = Field(ge=0, description="0-based slide_index as given in the context")
    claim: str = Field(min_length=1)


ARG_MODELS: dict[str, type[BaseModel]] = {
    ASSESS: RecordTurnAssessment,
    "log_misconception": LogMisconception,
    "update_syllabus_depth": UpdateSyllabusDepth,
    CALIBRATE: SetCalibration,
    "draw_diagram": DrawDiagram,
    "fact_check_slide": FactCheckSlide,
}

_DESCRIPTIONS = {
    ASSESS: "Classify the student's latest answer to your last question. Call this before replying. "
    "If the answer is incorrect because of a specific wrong belief, state it in misconception.",
    "log_misconception": "Record a specific misconception the student showed, so it is reviewed later.",
    "update_syllabus_depth": "Set the target depth for a chapter when the student asks for more or less depth.",
    CALIBRATE: "Record the student's target depth for the whole deck and what they already know. "
    "Call once calibration is done.",
    "draw_diagram": "Start drawing a diagram in the background. Returns immediately; keep talking.",
    "fact_check_slide": "Start a background fact-check of a claim on a slide that may be outdated or wrong. "
    "Returns immediately; keep talking.",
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
            payload = args.model_dump()
            payload.setdefault("slide_index", session.current_slide_index)  # where the student was looking
            job = self.jobs.dispatch(session, call.name, payload)
            return {"status": "dispatched", "job_id": job.job_id}
        if isinstance(args, LogMisconception):
            chapter_id = args.chapter_id or session.active_chapter_id
            return self.apply(
                project,
                lambda p: record_misconception(p, chapter_id, args.concept, args.description, session.current_slide_index),
            )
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
