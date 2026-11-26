"""Application settings.

Role-to-model mappings live here and nowhere else. Model fields default to
None on purpose: a role with no model configured fails loudly when it is
used, instead of silently falling back to a hardcoded model name.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict

Role = Literal["teacher_fast", "qa_vision", "deep_grader", "scribe_fast"]
ROLES: tuple[Role, ...] = ("teacher_fast", "qa_vision", "deep_grader", "scribe_fast")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_provider: str = "gemini"
    gemini_api_key: Optional[str] = None

    teacher_fast_model: Optional[str] = None
    qa_vision_model: Optional[str] = None
    deep_grader_model: Optional[str] = None
    scribe_fast_model: Optional[str] = None

    teacher_fast_provider: Optional[str] = None
    qa_vision_provider: Optional[str] = None
    deep_grader_provider: Optional[str] = None
    scribe_fast_provider: Optional[str] = None

    database_url: str = "sqlite:///./data/socratic.db"
    storage_dir: str = "./data/storage"

    def model_for(self, role: Role) -> Optional[str]:
        return getattr(self, f"{role}_model")

    def provider_for(self, role: Role) -> str:
        return getattr(self, f"{role}_provider") or self.llm_provider


@lru_cache
def get_settings() -> Settings:
    return Settings()
