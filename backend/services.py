"""Application wiring: one object that owns every long-lived dependency.

The API layer and the voice pipeline receive a ``Services`` and never build
dependencies themselves. Tests pass in their own router / STT / TTS.

Speech adapters are built on first use, so the server starts (and uploads,
slides and the whiteboard work) without GEMINI_API_KEY. The first voice turn
then reports a clear configuration error.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import AsyncContextManager, Callable, Optional

from sqlalchemy.engine import Engine

from backend.authoring.render import ChromeRenderer, RendererUnavailable, SlideRenderer, find_browser
from backend.authoring.tracker import GenerationTracker
from backend.config import Settings
from backend.curriculum.review import ReviewStore
from backend.db import init_db, make_engine
from backend.ingestion.slides import SlideStore
from backend.jobs.registry import JobRegistry
from backend.knowledge.store import KnowledgeStore
from backend.library.folders import FolderStore
from backend.llm.router import ModelRouter
from backend.skills.store import SkillTreeStore
from backend.speech.base import STTProvider, TTSProvider
from backend.speech.factory import build_stt, build_tts
from backend.state.manager import StateManager
from backend.storage.base import StorageBackend
from backend.storage.local import LocalDiskStorage
from backend.telemetry.recorder import UsageRecorder
from backend.telemetry.speech import MeteredSTT, MeteredTTS
from backend.workers import register_workers


RendererFactory = Callable[[], AsyncContextManager[SlideRenderer]]


@dataclass
class Services:
    settings: Settings
    engine: Engine
    storage: StorageBackend
    state: StateManager
    slides: SlideStore
    jobs: JobRegistry
    router: ModelRouter
    usage: UsageRecorder
    reviews: ReviewStore
    knowledge: KnowledgeStore
    trees: SkillTreeStore
    folders: FolderStore
    tree_locks: dict[str, asyncio.Lock] = field(default_factory=dict)  # one model call at a time for the same thing
    generations: GenerationTracker = field(default_factory=GenerationTracker)
    _stt: Optional[STTProvider] = field(default=None, repr=False)
    _tts: Optional[TTSProvider] = field(default=None, repr=False)
    _renderer_factory: Optional[RendererFactory] = field(default=None, repr=False)

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        router: Optional[ModelRouter] = None,
        stt: Optional[STTProvider] = None,
        tts: Optional[TTSProvider] = None,
        renderer_factory: Optional[RendererFactory] = None,
    ) -> "Services":
        engine = make_engine(settings.database_url)
        init_db(engine)
        storage = LocalDiskStorage(settings.storage_dir)
        usage = UsageRecorder(engine, free_tier=settings.free_tier)
        if router is not None and router.recorder is None:
            router.recorder = usage
        jobs = JobRegistry()
        register_workers(jobs)
        return cls(
            settings=settings,
            engine=engine,
            storage=storage,
            state=StateManager(engine),
            slides=SlideStore(engine, storage),
            jobs=jobs,
            router=router or ModelRouter(settings, recorder=usage),
            usage=usage,
            reviews=ReviewStore(engine),
            knowledge=KnowledgeStore(engine),
            trees=SkillTreeStore(engine),
            folders=FolderStore(engine),
            _stt=stt,
            _tts=tts,
            _renderer_factory=renderer_factory,
        )

    def slide_renderer(self) -> AsyncContextManager[SlideRenderer]:
        """A renderer for one deck (use with ``async with``). Raises RendererUnavailable at once
        when no browser is installed, so the API can say so before starting a generation."""
        if self._renderer_factory is not None:
            return self._renderer_factory()
        binary = find_browser(self.settings.slide_browser)
        if binary is None:
            raise RendererUnavailable(
                "Generating slides needs Chrome or Edge to draw them. Install one, or set SLIDE_BROWSER in .env "
                "to the browser's path."
            )
        return ChromeRenderer(binary)

    @property
    def stt(self) -> STTProvider:
        if self._stt is None:
            self._stt = MeteredSTT(build_stt(self.settings), self.usage, self.settings.stt_model or "stt")
        return self._stt

    @property
    def tts(self) -> TTSProvider:
        if self._tts is None:
            self._tts = MeteredTTS(build_tts(self.settings), self.usage, self.settings.tts_model or "tts")
        return self._tts
