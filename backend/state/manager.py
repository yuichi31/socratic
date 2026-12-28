from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Callable, Optional, TypeVar

from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from backend.db.models import ProjectRecord, SlideRecord
from backend.llm.schemas import TextPart
from backend.state.models import ProjectState, SessionState, TutorMode

INTERRUPTED_MARKER = "[user interrupted]"

T = TypeVar("T")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class ProjectNotFound(KeyError):
    pass


class SessionStore:
    """In-memory home for SessionState (Phase 0). Swap for a short-lived cache later."""

    def __init__(self) -> None:
        self._sessions: dict[str, SessionState] = {}

    def put(self, session: SessionState) -> None:
        self._sessions[session.session_id] = session

    def get(self, session_id: str) -> Optional[SessionState]:
        return self._sessions.get(session_id)

    def remove(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)

    def has_other_session(self, user_id: str, project_id: str, exclude_session_id: str) -> bool:
        return any(
            s.user_id == user_id and s.project_id == project_id and s.session_id != exclude_session_id
            for s in self._sessions.values()
        )

    def __contains__(self, session_id: str) -> bool:
        return session_id in self._sessions

    def __len__(self) -> int:
        return len(self._sessions)


def _replace_text(message, new_text: str) -> None:
    """Put ``new_text`` in the first text part; empty the rest.

    Empty text parts that carry provider_metadata (e.g. a Gemini thought
    signature) are kept; plain ones are dropped.
    """
    parts, placed = [], False
    for part in message.parts:
        if not isinstance(part, TextPart):
            parts.append(part)
        elif not placed and new_text:
            parts.append(part.model_copy(update={"text": new_text}))
            placed = True
        elif part.provider_metadata:
            parts.append(part.model_copy(update={"text": ""}))
    message.parts = parts


def _to_record(state: ProjectState) -> ProjectRecord:
    return ProjectRecord(**state.model_dump(mode="json"))


def _to_state(record: ProjectRecord) -> ProjectState:
    return ProjectState.model_validate(record.model_dump())


class StateManager:
    def __init__(self, engine: Engine, sessions: Optional[SessionStore] = None) -> None:
        self.engine = engine
        self.sessions = sessions or SessionStore()

    # ProjectState (persistent)

    def create_project(self, project_id: str, user_id: str = "local", **fields) -> ProjectState:
        state = ProjectState(project_id=project_id, user_id=user_id, **{"touched_at": _now(), **fields})
        with Session(self.engine) as db:
            if db.get(ProjectRecord, (user_id, project_id)) is not None:
                raise ValueError(f"project already exists: {user_id}/{project_id}")
            db.add(_to_record(state))
            db.commit()
        return state

    def get_project(self, user_id: str, project_id: str) -> ProjectState:
        with Session(self.engine) as db:
            record = db.get(ProjectRecord, (user_id, project_id))
            if record is None:
                raise ProjectNotFound(f"{user_id}/{project_id}")
            return _to_state(record)

    def save_project(self, state: ProjectState) -> None:
        with Session(self.engine) as db:
            record = db.get(ProjectRecord, (state.user_id, state.project_id))
            if record is None:
                raise ProjectNotFound(f"{state.user_id}/{state.project_id}")
            for key, value in state.model_dump(mode="json").items():
                setattr(record, key, value)
            db.add(record)
            db.commit()

    def update_project(
        self, user_id: str, project_id: str, change: Callable[[ProjectState], T]
    ) -> tuple[ProjectState, T]:
        """Load the latest stored project, apply ``change``, save, return both.

        Use this instead of save_project whenever more than one place can hold a
        copy of the same project (the voice session, REST handlers): it applies
        your change to the stored version, so other writers' changes survive.
        """
        with Session(self.engine) as db:
            record = db.get(ProjectRecord, (user_id, project_id))
            if record is None:
                raise ProjectNotFound(f"{user_id}/{project_id}")
            state = _to_state(record)
            outcome = change(state)
            state.touched_at = _now()
            for key, value in state.model_dump(mode="json").items():
                setattr(record, key, value)
            db.add(record)
            db.commit()
        return state, outcome

    def list_projects(self, user_id: str = "local") -> list[ProjectState]:
        with Session(self.engine) as db:
            rows = db.exec(select(ProjectRecord).where(ProjectRecord.user_id == user_id)).all()
            return [_to_state(r) for r in rows]

    def delete_project(self, user_id: str, project_id: str) -> None:
        with Session(self.engine) as db:
            record = db.get(ProjectRecord, (user_id, project_id))
            if record is None:
                raise ProjectNotFound(f"{user_id}/{project_id}")
            slides = db.exec(
                select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)
            ).all()
            for slide in slides:
                db.delete(slide)
            db.delete(record)
            db.commit()

    # SessionState (ephemeral)

    def start_session(self, user_id: str, project_id: str) -> SessionState:
        project = self.get_project(user_id, project_id)
        resuming = bool(project.rolling_summary) or project.calibrated
        chapter = project.chapter_for_slide(project.last_slide_index)
        session = SessionState(
            session_id=f"sess_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            user_id=user_id,
            mode=TutorMode.EXPLAIN if resuming else TutorMode.CALIBRATE,
            current_slide_index=project.last_slide_index,
            active_chapter_id=chapter.chapter_id if chapter else None,
            probe_attempts=0,
        )
        self.sessions.put(session)
        return session

    def record_interruption(self, session: SessionState, turn_id: str, heard_text: str) -> None:
        """Cut the tutor's reply in ``turn_id`` down to what the student heard.

        ``heard_text`` is the prefix of the turn's spoken text that was played
        (see ``backend.voice.timeline.heard_text``). Only its word count is used,
        so whitespace differences don't matter. A reply can span several
        assistant messages (text, tool call, more text): messages that were
        heard in full stay as they are; the one cut off ends with
        "[user interrupted]"; later ones lose their text. Tool calls and
        signature-carrying parts are always kept, so tool pairs stay intact.
        """
        replies = [
            m
            for m in session.recent_turns
            if m.turn_id == turn_id and m.role == "assistant" and any(isinstance(p, TextPart) for p in m.parts)
        ]
        if not replies:
            raise KeyError(f"no assistant text in turn {turn_id!r}")
        remaining = len(heard_text.split())
        cut = False
        for index, message in enumerate(replies):
            words = message.text.split()
            is_last = index == len(replies) - 1
            if not cut and (remaining > len(words) or (remaining == len(words) and not is_last)):
                remaining -= len(words)  # heard in full
                continue
            if not cut:
                heard = " ".join(words[:remaining])
                _replace_text(message, f"{heard} {INTERRUPTED_MARKER}" if heard else INTERRUPTED_MARKER)
                cut = True
            else:
                _replace_text(message, "")
            message.interrupted = True
        if session.active_turn_id == turn_id:
            session.active_turn_id = None

    def close_session(self, session: SessionState, summary_text: str) -> ProjectState:
        keep_slide = not self.sessions.has_other_session(session.user_id, session.project_id, session.session_id)

        def close(project: ProjectState) -> None:
            project.rolling_summary = summary_text
            if keep_slide:
                project.last_slide_index = session.current_slide_index

        project, _ = self.update_project(session.user_id, session.project_id, close)
        self.sessions.remove(session.session_id)
        session.recent_turns.clear()
        session.pending_events.clear()
        return project
