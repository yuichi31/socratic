from __future__ import annotations

import pytest

from backend.config import Settings
from backend.db import init_db, make_engine
from backend.state import StateManager
from backend.storage import LocalDiskStorage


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
