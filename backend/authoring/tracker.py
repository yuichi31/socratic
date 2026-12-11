"""In-memory status of deck generations, so the API can return at once and the UI can poll.

A generation takes minutes (plan, then every slide written, rendered, reviewed
and repaired), far longer than an HTTP request should stay open. The API
starts the work as an asyncio task, hands back a generation id, and the UI
polls ``GET /api/generations/{id}``. State is per process and is lost on
restart, which is fine for a single-user local app: a lost generation simply
has to be started again.

A deck is ready to open as soon as its first slides are saved (``READY_SLIDES``), so the status also
tracks the project it belongs to and how many leading slides are ready; the rest keep building.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Any, Coroutine, Optional

from backend.authoring.pipeline import Progress

MAX_KEPT = 50  # finished generations kept for polling; the oldest are dropped first
READY_SLIDES = 3  # the lecture opens once this many leading slides are saved (or all of them, if fewer)


@dataclass
class Generation:
    generation_id: str
    kind: str = "deck"  # deck (plan and every slide) | slide (one redo) | extra (an extra slide)
    stage: str = "queued"  # queued | planning | writing | saving | done | failed
    done: int = 0
    total: int = 0
    message: str = "Starting"
    project_id: Optional[str] = None
    error: Optional[str] = None
    # A deck is ready to open once its leading slides are saved: the project exists and the student can
    # start, while the rest of the slides are still being drawn. ready_slides is that contiguous prefix.
    ready: bool = False
    ready_slides: int = 0
    started_at: float = field(default_factory=time.time)
    finished_at: Optional[float] = None

    @property
    def finished(self) -> bool:
        return self.stage in ("done", "failed")

    def public(self) -> dict[str, Any]:
        data = asdict(self)
        data["elapsed_s"] = round((self.finished_at or time.time()) - self.started_at, 1)
        return data


def contiguous_prefix(saved: set[int]) -> int:
    """How many slides from index 0 on are saved: the lecture can be taught up to here, in order."""
    n = 0
    while n in saved:
        n += 1
    return n


class GenerationTracker:
    def __init__(self) -> None:
        self._items: dict[str, Generation] = {}
        self._tasks: set[asyncio.Task] = set()  # strong references: asyncio keeps only weak ones

    def start(self, kind: str = "deck") -> Generation:
        self._prune()
        gen = Generation(generation_id=f"gen_{uuid.uuid4().hex[:12]}", kind=kind)
        self._items[gen.generation_id] = gen
        return gen

    def open_project(self, generation_id: str, project_id: str) -> None:
        """The project exists (its plan is saved), before any slide is: the status can now name it."""
        gen = self._items.get(generation_id)
        if gen and not gen.finished:
            gen.project_id = project_id

    def slide_ready(self, generation_id: str, ready_prefix_len: int, total: int) -> None:
        """``ready_prefix_len`` leading slides are saved out of ``total``. The deck becomes ready once the
        prefix reaches READY_SLIDES, or all of the slides when the deck is shorter than that."""
        gen = self._items.get(generation_id)
        if gen is None or gen.finished:
            return
        gen.total, gen.ready_slides = total, ready_prefix_len
        if ready_prefix_len >= min(READY_SLIDES, total):
            gen.ready = True

    def active_for(self, project_id: str) -> Optional[Generation]:
        """The newest deck still being built for this project, or None."""
        running = [g for g in self._items.values()
                   if g.kind == "deck" and g.project_id == project_id and not g.finished]
        return max(running, key=lambda g: g.started_at, default=None)

    def failed_for(self, project_id: str) -> Optional[Generation]:
        """The newest deck build of this project that failed, or None. Tells the student why slides are missing."""
        failed = [g for g in self._items.values()
                  if g.kind == "deck" and g.project_id == project_id and g.stage == "failed"]
        return max(failed, key=lambda g: g.started_at, default=None)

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
        gen.ready = True

    def fail(self, generation_id: str, error: str, *, project_gone: bool = False) -> None:
        gen = self._items[generation_id]
        gen.stage, gen.error, gen.message, gen.finished_at = "failed", error, error, time.time()
        if project_gone:  # the project was cleaned up after a failed build: do not point the UI at it
            gen.project_id = None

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
