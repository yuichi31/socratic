"""Application wiring: one object that owns every long-lived dependency.

The API layer and the voice pipeline receive a ``Services`` and never build
dependencies themselves. Tests pass in their own router / STT / TTS.

Speech adapters are built on first use, so the server starts (and uploads,
slides and the whiteboard work) without GEMINI_API_KEY. The first voice turn
then reports a clear configuration error.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from sqlalchemy.engine import Engine

from backend.config import Settings
from backend.db import init_db, make_engine
from backend.ingestion.slides import SlideStore
from backend.jobs.registry import JobRegistry
from backend.llm.router import ModelRouter
from backend.speech.base import STTProvider, TTSProvider
from backend.speech.factory import build_stt, build_tts
from backend.state.manager import StateManager
from backend.storage.base import StorageBackend
from backend.storage.local import LocalDiskStorage


@dataclass
class Services:
    settings: Settings
    engine: Engine
    storage: StorageBackend
    state: StateManager
    slides: SlideStore
    jobs: JobRegistry
    router: ModelRouter
    _stt: Optional[STTProvider] = field(default=None, repr=False)
    _tts: Optional[TTSProvider] = field(default=None, repr=False)

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        router: Optional[ModelRouter] = None,
        stt: Optional[STTProvider] = None,
        tts: Optional[TTSProvider] = None,
    ) -> "Services":
        engine = make_engine(settings.database_url)
        init_db(engine)
        storage = LocalDiskStorage(settings.storage_dir)
        return cls(
            settings=settings,
            engine=engine,
            storage=storage,
            state=StateManager(engine),
            slides=SlideStore(engine, storage),
            jobs=JobRegistry(),
            router=router or ModelRouter(settings),
            _stt=stt,
            _tts=tts,
        )

    @property
    def stt(self) -> STTProvider:
        if self._stt is None:
            self._stt = build_stt(self.settings)
        return self._stt

    @property
    def tts(self) -> TTSProvider:
        if self._tts is None:
            self._tts = build_tts(self.settings)
        return self._tts
