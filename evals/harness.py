"""Shared eval plumbing: contexts, generated images, checks, transcripts, judge."""

from __future__ import annotations

import io
import json
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from PIL import Image, ImageDraw, ImageFont

from backend.agents.teacher import TeacherAgent, TeacherTurnResult
from backend.config import Settings
from backend.db import init_db, make_engine
from backend.jobs.registry import JobRegistry
from backend.llm.providers.mock import MockProvider, RecordedRequest
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, ImagePart, TextPart, ToolCallPart, ToolResultPart
from backend.state.manager import StateManager
from backend.state.models import ProjectState, SessionState, TutorMode


# images


def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow < 10.1
        return ImageFont.load_default()


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_slide_png(title: str, body: str = "") -> bytes:
    img = Image.new("RGB", (1280, 720), "white")
    d = ImageDraw.Draw(img)
    d.text((60, 50), title, fill="black", font=_font(48))
    y = 160
    for line in body.split("\n"):
        d.text((60, y), line, fill="black", font=_font(30))
        y += 46
    return png_bytes(img)


def make_whiteboard_png() -> bytes:
    """Two boxes, A (left) and B (right). The arrow points from B to A (A <-- B),
    but the label claims "Data flows from A to B": the error to catch."""
    img = Image.new("RGB", (1000, 500), "white")
    d = ImageDraw.Draw(img)
    big, small = _font(64), _font(36)
    d.rectangle((80, 160, 300, 320), outline="black", width=6)
    d.rectangle((700, 160, 920, 320), outline="black", width=6)
    d.text((165, 200), "A", fill="black", font=big)
    d.text((785, 200), "B", fill="black", font=big)
    d.line((690, 240, 320, 240), fill="black", width=6)  # shaft from B toward A
    d.polygon([(310, 240), (350, 215), (350, 265)], fill="black")  # head at A
    d.text((250, 380), "Data flows from A to B", fill="black", font=small)
    return png_bytes(img)


# checks


@dataclass
class Check:
    name: str
    passed: bool
    detail: str = ""


def check(name: str, condition: Any, detail: str = "") -> Check:
    return Check(name, bool(condition), detail)


# context


@dataclass
class EvalContext:
    mode: str  # "mock" | "live"
    settings: Settings
    manager: StateManager
    jobs: JobRegistry
    router: ModelRouter
    agent: TeacherAgent
    mock: Optional[MockProvider]
    project: ProjectState = None  # type: ignore[assignment]
    session: SessionState = None  # type: ignore[assignment]
    results: list[TeacherTurnResult] = field(default_factory=list)
    notes: dict[str, Any] = field(default_factory=dict)

    @property
    def requests(self) -> list[RecordedRequest]:
        return self.mock.requests if self.mock else []

    def new_project(self, **fields) -> ProjectState:
        self.project = self.manager.create_project("proj_eval", **fields)
        return self.project

    def new_session(self, mode: TutorMode, slide_index: int, **fields) -> SessionState:
        self.session = self.manager.start_session("local", self.project.project_id)
        self.session.mode = mode
        self.session.current_slide_index = slide_index
        chapter = self.project.chapter_for_slide(slide_index)
        self.session.active_chapter_id = chapter.chapter_id if chapter else None
        for k, v in fields.items():
            setattr(self.session, k, v)
        return self.session

    def turn(self, user_text: str, slide_png: bytes, **kw) -> TeacherTurnResult:
        result = self.agent.run_turn(self.project, self.session, user_text, slide_png, **kw)
        self.results.append(result)
        return result


def build_context(mode: str, settings: Settings, script: Optional[list] = None) -> EvalContext:
    engine = make_engine("sqlite://")
    init_db(engine)
    manager = StateManager(engine)
    jobs = JobRegistry()
    mock = None
    if mode == "mock":
        mock = MockProvider(script=list(script or []))
        settings = settings.model_copy(update={"llm_provider": "mock", "teacher_fast_model": "mock-teacher"})
        router = ModelRouter(settings, {"mock": mock})
    else:
        router = ModelRouter(settings)
    agent = TeacherAgent(router, jobs, state_manager=manager)
    return EvalContext(mode, settings, manager, jobs, router, agent, mock)


# request inspection helpers (mock mode)


def current_user_message(req: RecordedRequest) -> CanonicalMessage:
    return [m for m in req.messages if m.role == "user"][-1]


def image_labels(message: CanonicalMessage, with_data: bool = True) -> list[str]:
    return [p.label or "" for p in message.parts if isinstance(p, ImagePart) and (p.data is not None) == with_data]


def tool_results(req: RecordedRequest, name: str) -> list[dict]:
    return [p.result for m in req.messages for p in m.parts if isinstance(p, ToolResultPart) and p.name == name]


# transcript + judge (live mode)


def transcript(session: SessionState) -> str:
    lines = []
    for m in session.recent_turns:
        for p in m.parts:
            if isinstance(p, TextPart) and p.text:
                who = {"user": "STUDENT", "assistant": "TUTOR"}.get(m.role, m.role.upper())
                lines.append(f"{who}: {p.text}")
            elif isinstance(p, ImagePart):
                lines.append(f"[{'image' if p.data else 'image removed'}: {p.label or p.placeholder}]")
            elif isinstance(p, ToolCallPart):
                lines.append(f"[tutor called {p.name}({json.dumps(p.arguments)})]")
            elif isinstance(p, ToolResultPart):
                lines.append(f"[tool {p.name} returned {json.dumps(p.result)}]")
    return "\n".join(lines)


JUDGE_SCHEMA = {
    "type": "object",
    "properties": {"pass": {"type": "boolean"}, "reason": {"type": "string"}},
    "required": ["pass", "reason"],
}


def judge(ctx: EvalContext, rubric: str, material: str, images: Optional[list[bytes]] = None) -> Check:
    prompt = (
        "You are grading one AI tutor reply against a rubric. Be strict: pass only if every "
        "requirement in the rubric is met.\n\n"
        f"RUBRIC:\n{rubric}\n\nCONVERSATION (the reply to grade is the last TUTOR line):\n{material}\n\n"
        'Answer as JSON: {"pass": true|false, "reason": "<one sentence>"}'
    )
    parts: list = [TextPart(text=prompt)]
    parts += [ImagePart(data=img, label="image the student showed") for img in images or []]
    response = ctx.router.generate(
        "deep_grader", [CanonicalMessage(role="user", parts=parts)], response_schema=JUDGE_SCHEMA
    )
    try:
        verdict = json.loads(response.text)
        return Check("judge: rubric", bool(verdict["pass"]), str(verdict.get("reason", "")))
    except (ValueError, KeyError, TypeError) as exc:
        return Check("judge: rubric", False, f"unparseable judge output ({exc}): {response.text[:200]}")


@dataclass
class Fixture:
    number: int
    name: str
    title: str
    rubric: str
    mock_script: Callable[[], list]
    run: Callable[[EvalContext], None]
    mock_checks: Callable[[EvalContext], list[Check]]
    live_checks: Callable[[EvalContext], list[Check]]
