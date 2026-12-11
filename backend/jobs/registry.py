"""Background jobs for async tools and the Scribe.

``dispatch`` registers a job and returns at once (the Teacher keeps talking).
If a handler is registered for the job's kind *and* the session is attached
(a live voice session), the job also runs as an asyncio task:

  dispatched --handler--> completed (result) | failed (error) | cancelled

Status notices go to the session's ``pending_events`` (so the Teacher hears
about them on its next turn) unless the job was dispatched with
``announce=False``, and to the session's listener (the voice session forwards
them to the browser).

Without handlers or an attached session (unit tests, evals) jobs just stay
``dispatched``; tests complete them by hand with ``complete`` / ``fail``.

Concurrency is bounded (``max_concurrent``) and every task of a session is
cancelled when it detaches. Handlers run inside a telemetry scope tagged with
the session, so their model calls are attributed to it.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
from dataclasses import dataclass, field, replace
from typing import Any, Awaitable, Callable, Literal, Optional

from backend.state.models import SessionState
from backend.telemetry import tag

log = logging.getLogger(__name__)

JobStatus = Literal["dispatched", "completed", "failed", "cancelled"]
DEFAULT_JOB_TIMEOUT_S = 180


@dataclass
class Job:
    job_id: str
    kind: str
    payload: dict[str, Any]
    session_id: str
    status: JobStatus = "dispatched"
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None
    announce: bool = True


@dataclass
class JobContext:
    """What a handler gets besides the job: the live session and app services.

    ``client`` is the voice session's browser channel (render requests); None
    when there is no browser.
    """

    session: SessionState
    services: Any  # backend.services.Services (not imported: it imports this module)
    client: Any = None


Handler = Callable[[Job, JobContext], Awaitable[dict[str, Any]]]
Listener = Callable[[Job], Awaitable[None]]


@dataclass
class _Attachment:
    context: JobContext
    listener: Optional[Listener]
    tasks: set[asyncio.Task] = field(default_factory=set)


@dataclass
class JobRegistry:
    max_concurrent: int = 3
    timeout_s: float = DEFAULT_JOB_TIMEOUT_S
    _jobs: dict[str, Job] = field(default_factory=dict)
    _sessions: dict[str, SessionState] = field(default_factory=dict)
    _ids: itertools.count = field(default_factory=lambda: itertools.count(1))
    _handlers: dict[str, Handler] = field(default_factory=dict)
    _timeouts: dict[str, float] = field(default_factory=dict)  # per-kind overrides of timeout_s
    _attached: dict[str, _Attachment] = field(default_factory=dict)
    _slots: Optional[asyncio.Semaphore] = None

    # wiring

    def register(self, kind: str, handler: Handler, timeout_s: Optional[float] = None) -> None:
        """Run ``kind`` jobs with ``handler``; ``timeout_s`` overrides the registry's default for this kind."""
        self._handlers[kind] = handler
        if timeout_s is not None:
            self._timeouts[kind] = timeout_s

    def unregister(self, kind: str) -> None:
        """Stop running jobs of this kind (they stay ``dispatched``, as without a handler)."""
        self._handlers.pop(kind, None)

    def attach(self, context: JobContext, listener: Optional[Listener] = None) -> None:
        """Run jobs for this session from now on (a voice session has started)."""
        self._attached[context.session.session_id] = _Attachment(context, listener)

    async def detach(self, session_id: str) -> None:
        """Stop running jobs for a session and cancel the ones in flight."""
        attachment = self._attached.pop(session_id, None)
        if attachment is not None:
            for task in list(attachment.tasks):
                task.cancel()
            if attachment.tasks:
                await asyncio.gather(*attachment.tasks, return_exceptions=True)
        stale_ids = [jid for jid, job in self._jobs.items() if job.session_id == session_id]
        for jid in stale_ids:
            self._jobs.pop(jid, None)
            self._sessions.pop(jid, None)

    # lifecycle

    def dispatch(self, session: SessionState, kind: str, payload: dict[str, Any], *, announce: bool = True) -> Job:
        job = Job(
            job_id=f"job_{next(self._ids)}", kind=kind, payload=dict(payload), session_id=session.session_id,
            announce=announce,
        )
        self._jobs[job.job_id] = job
        self._sessions[job.job_id] = session
        if announce:
            session.pending_events.append(f"[Job {job.job_id} dispatched: {self._describe(job)}]")
        attachment = self._attached.get(session.session_id)
        if attachment is not None:
            self._notify(attachment, job)
            if kind in self._handlers:
                task = asyncio.get_running_loop().create_task(self._run(job, attachment))
                attachment.tasks.add(task)
                task.add_done_callback(attachment.tasks.discard)
        return job

    def complete(self, job_id: str, result: dict[str, Any]) -> Job:
        job = self._open(job_id)
        job.status, job.result = "completed", dict(result)
        summary = result.get("summary")
        suffix = f" - {summary}" if summary else ""
        self._announce(job, f"[Job {job_id} completed: {self._describe(job)}{suffix}]")
        return job

    def fail(self, job_id: str, error: str) -> Job:
        job = self._open(job_id)
        job.status, job.error = "failed", error
        self._announce(job, f"[Job {job_id} failed: {self._describe(job)} - {error}]")
        return job

    def get(self, job_id: str) -> Job:
        return self._jobs[job_id]

    def jobs(self, session_id: Optional[str] = None, kind: Optional[str] = None) -> list[Job]:
        return [
            j
            for j in self._jobs.values()
            if (session_id is None or j.session_id == session_id) and (kind is None or j.kind == kind)
        ]

    # internals

    async def _run(self, job: Job, attachment: _Attachment) -> None:
        if self._slots is None:
            self._slots = asyncio.Semaphore(self.max_concurrent)
        session = attachment.context.session
        timeout = self._timeouts.get(job.kind, self.timeout_s)
        try:
            async with self._slots:
                with tag(session_id=session.session_id, project_id=session.project_id, purpose=f"job.{job.kind}"):
                    result = await asyncio.wait_for(self._handlers[job.kind](job, attachment.context), timeout)
            self.complete(job.job_id, result)
        except asyncio.CancelledError:
            if job.status == "dispatched":
                job.status = "cancelled"
            raise
        except asyncio.TimeoutError:
            self.fail(job.job_id, f"took longer than {timeout:.0f} s")
        except Exception as exc:
            log.exception("job %s (%s) failed", job.job_id, job.kind)
            self.fail(job.job_id, str(exc) or type(exc).__name__)
        self._notify(attachment, job)

    def _notify(self, attachment: _Attachment, job: Job) -> None:
        if attachment.listener is None:
            return
        snapshot = replace(job, payload=dict(job.payload), result=dict(job.result) if job.result is not None else None)

        async def deliver() -> None:
            try:
                await attachment.listener(snapshot)  # type: ignore[misc]
            except Exception:  # pragma: no cover - a closed socket must not break the job
                log.debug("job listener failed", exc_info=True)

        task = asyncio.get_running_loop().create_task(deliver())
        attachment.tasks.add(task)
        task.add_done_callback(attachment.tasks.discard)

    def _announce(self, job: Job, event: str) -> None:
        if job.announce:
            self._sessions[job.job_id].pending_events.append(event)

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
        if job.kind == "make_slide" and "after_slide" in job.payload:
            return f"make_slide after slide {job.payload['after_slide'] + 1}"
        return job.kind
