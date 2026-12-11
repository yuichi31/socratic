from __future__ import annotations

import pytest

from backend.config import Settings
from backend.db import init_db, make_engine
from backend.state import StateManager
from backend.storage import LocalDiskStorage


@pytest.fixture(autouse=True)
def _clear_api_env(monkeypatch):
    """Keep offline tests deterministic even when GEMINI_API_KEY or model overrides are set in the shell."""
    for name in (
        "GEMINI_API_KEY",
        "LLM_PROVIDER",
        "TEACHER_FAST_MODEL",
        "ASSESSOR_FAST_MODEL",
        "QA_VISION_MODEL",
        "DEEP_GRADER_MODEL",
        "SCRIBE_FAST_MODEL",
        "STT_MODEL",
        "TTS_MODEL",
        "THINKING_LEVEL",
        "TEACHER_FAST_THINKING_LEVEL",
        "ASSESSOR_FAST_THINKING_LEVEL",
        "QA_VISION_THINKING_LEVEL",
        "DEEP_GRADER_THINKING_LEVEL",
        "SCRIBE_FAST_THINKING_LEVEL",
        "MODEL_PROFILE",
        "CHEAP_MODEL",
        "CHEAP_THINKING_LEVEL",
        "FREE_FALLBACK_MODEL",
        "GEMINI_API_KEY_FREE",
        "GEMINI_FREE_API_KEY",
        "DECK_PARALLEL",
        "MODEL_MAX_RETRIES",
    ):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def anyio_backend() -> str:
    """Async tests (marked anyio) run on asyncio."""
    return "asyncio"


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        _env_file=None,
        llm_provider="mock",
        teacher_fast_model="mock-teacher",
        qa_vision_model="mock-vision",
        deep_grader_model="mock-grader",
        scribe_fast_model="mock-scribe",
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        storage_dir=str(tmp_path / "storage"),
    )


@pytest.fixture
def engine(settings):
    eng = make_engine(settings.database_url)
    init_db(eng)
    yield eng
    eng.dispose()


@pytest.fixture
def storage(settings) -> LocalDiskStorage:
    return LocalDiskStorage(settings.storage_dir)


@pytest.fixture
def manager(engine) -> StateManager:
    return StateManager(engine)
