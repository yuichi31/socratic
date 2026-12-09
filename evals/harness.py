"""Eval plumbing shared by every fixture: the Fixture contract, checks and EvalContext.

Fixtures import everything they need from here; images live in evals/images.py
and the live-mode judge in evals/judge.py.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from backend.agents.teacher import TeacherAgent, TeacherTurnResult
from backend.config import Settings
from backend.db import init_db, make_engine
from backend.jobs.registry import JobRegistry
from backend.llm.providers.mock import MockProvider, RecordedRequest
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, ImagePart, ToolResultPart
from backend.state.manager import StateManager
from backend.state.models import ProjectState, SessionState, TutorMode
from evals.checks import Check, check  # noqa: F401  (re-exported for fixtures)
from evals.images import make_slide_png, make_whiteboard_png, png_bytes  # noqa: F401
from evals.judge import JUDGE_SCHEMA, judge, transcript  # noqa: F401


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
    # One event loop for the whole fixture: the Gemini client's connection pool is
    # bound to the loop it first ran on, so a fresh asyncio.run() per call fails
    # with "Event loop is closed" from the second call on.
    loop: asyncio.AbstractEventLoop = field(default_factory=asyncio.new_event_loop)

    def run(self, coro):
        """Run a coroutine to completion on this fixture's event loop."""
        return self.loop.run_until_complete(coro)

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
        """Run one teacher turn to completion (fixtures are plain sync functions)."""
        result = self.run(self.agent.run_turn(self.project, self.session, user_text, slide_png, **kw))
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
