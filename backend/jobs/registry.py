"""In-memory job registry for async tools (Phase 0: no worker).

Dispatching returns immediately; status notices are appended to the owning
session's ``pending_events`` so the Teacher hears about them on a later turn.
Phase 3 replaces this with a real task queue behind the same interface.
"""

from __future__ import annotations

import itertools
from dataclasses import dataclass, field
from typing import Any, Literal, Optional

from backend.state.models import SessionState

JobStatus = Literal["dispatched", "completed", "failed"]


@dataclass
class Job:
    job_id: str
    kind: str
    payload: dict[str, Any]
    session_id: str
    status: JobStatus = "dispatched"
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None


@dataclass
class JobRegistry:
    _jobs: dict[str, Job] = field(default_factory=dict)
    _sessions: dict[str, SessionState] = field(default_factory=dict)
    _ids: itertools.count = field(default_factory=lambda: itertools.count(1))

    def dispatch(self, session: SessionState, kind: str, payload: dict[str, Any]) -> Job:
        job = Job(job_id=f"job_{next(self._ids)}", kind=kind, payload=dict(payload), session_id=session.session_id)
        self._jobs[job.job_id] = job
        self._sessions[job.job_id] = session
        session.pending_events.append(f"[Job {job.job_id} dispatched: {self._describe(job)}]")
        return job

    def complete(self, job_id: str, result: dict[str, Any]) -> Job:
        job = self._open(job_id)
        job.status, job.result = "completed", dict(result)
        summary = result.get("summary")
        suffix = f" - {summary}" if summary else ""
        self._sessions[job_id].pending_events.append(f"[Job {job_id} completed: {self._describe(job)}{suffix}]")
        return job

    def fail(self, job_id: str, error: str) -> Job:
        job = self._open(job_id)
        job.status, job.error = "failed", error
        self._sessions[job_id].pending_events.append(f"[Job {job_id} failed: {self._describe(job)} - {error}]")
        return job

    def get(self, job_id: str) -> Job:
        return self._jobs[job_id]

    def jobs(self, session_id: Optional[str] = None, kind: Optional[str] = None) -> list[Job]:
        return [
            j
            for j in self._jobs.values()
            if (session_id is None or j.session_id == session_id) and (kind is None or j.kind == kind)
        ]

    def _open(self, job_id: str) -> Job:
        job = self._jobs[job_id]
        if job.status != "dispatched":
            raise ValueError(f"{job_id} is already {job.status}")
        return job

    @staticmethod
    def _describe(job: Job) -> str:
        if job.kind == "fact_check_slide" and "slide_index" in job.payload:
            return f"fact_check_slide on slide {job.payload['slide_index']}"
        if job.kind == "draw_diagram" and "format" in job.payload:
            return f"draw_diagram ({job.payload['format']})"
        return job.kind
