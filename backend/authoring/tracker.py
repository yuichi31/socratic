"""In-memory status of deck generations, so the API can return at once and the UI can poll.

A generation takes minutes (plan, then every slide written, rendered, reviewed
and repaired), far longer than an HTTP request should stay open. The API
starts the work as an asyncio task, hands back a generation id, and the UI
polls ``GET /api/generations/{id}``. State is per process and is lost on
restart, which is fine for a single-user local app: a lost generation simply
has to be started again.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Any, Coroutine, Optional

from backend.authoring.pipeline import Progress

MAX_KEPT = 50  # finished generations kept for polling; the oldest are dropped first


@dataclass
class Generation:
    generation_id: str
    kind: str = "deck"  # deck | redo | extra: what the UI asked for, so it can read the result
    stage: str = "queued"  # queued | planning | writing | saving | done | failed
    done: int = 0
    total: int = 0
    message: str = "Starting"
    project_id: Optional[str] = None
    error: Optional[str] = None
    started_at: float = field(default_factory=time.time)
    finished_at: Optional[float] = None

    @property
    def finished(self) -> bool:
        return self.stage in ("done", "failed")

    def public(self) -> dict[str, Any]:
        data = asdict(self)
        data["elapsed_s"] = round((self.finished_at or time.time()) - self.started_at, 1)
        return data


class GenerationTracker:
    def __init__(self) -> None:
        self._items: dict[str, Generation] = {}
        self._tasks: set[asyncio.Task] = set()  # strong references: asyncio keeps only weak ones

    def start(self, kind: str = "deck") -> Generation:
        self._prune()
        gen = Generation(generation_id=f"gen_{uuid.uuid4().hex[:12]}", kind=kind)
        self._items[gen.generation_id] = gen
        return gen

    def get(self, generation_id: str) -> Optional[Generation]:
        return self._items.get(generation_id)

    def progress(self, generation_id: str, update: Progress) -> None:
        gen = self._items.get(generation_id)
        if gen and not gen.finished:
            gen.stage, gen.done, gen.total, gen.message = update.stage, update.done, update.total, update.message

    def finish(self, generation_id: str, project_id: str) -> None:
        gen = self._items[generation_id]
        gen.stage, gen.project_id, gen.message, gen.finished_at = "done", project_id, "Ready", time.time()
        gen.done = gen.total

    def fail(self, generation_id: str, error: str) -> None:
        gen = self._items[generation_id]
        gen.stage, gen.error, gen.message, gen.finished_at = "failed", error, error, time.time()

    def run(self, coro: Coroutine[Any, Any, Any]) -> asyncio.Task:
        task = asyncio.get_running_loop().create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def wait_all(self) -> None:
        """For tests and shutdown: wait until every running generation has finished."""
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    async def cancel_all(self) -> None:
        """On server shutdown: cancel any in-flight generation tasks so subprocesses exit cleanly."""
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def _prune(self) -> None:
        finished = sorted((g for g in self._items.values() if g.finished), key=lambda g: g.finished_at or 0)
        for gen in finished[: max(0, len(finished) - MAX_KEPT + 1)]:
            del self._items[gen.generation_id]
