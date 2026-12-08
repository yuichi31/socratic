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

# Canonical reasoning-effort levels. Provider adapters translate them
# (Gemini: ThinkingConfig.thinking_level). Thinking tokens bill as output and
# delay the first spoken word, so this is the main cost/latency knob.
ThinkingLevel = Literal["minimal", "low", "medium", "high"]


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

    # Thinking level for every role unless a role overrides it. None = the
    # model's own default (high on Gemini 4, which is slow and costly for voice).
    thinking_level: Optional[ThinkingLevel] = "medium"
    teacher_fast_thinking_level: Optional[ThinkingLevel] = None
    qa_vision_thinking_level: Optional[ThinkingLevel] = None
    deep_grader_thinking_level: Optional[ThinkingLevel] = None
    scribe_fast_thinking_level: Optional[ThinkingLevel] = None

    # Speech (Phase 1). Same GEMINI_API_KEY; the speech models need the v1beta API.
    stt_provider: str = "gemini"
    tts_provider: str = "gemini"
    stt_model: Optional[str] = None
    tts_model: Optional[str] = None
    stt_language: Optional[str] = None  # BCP-47, e.g. "en-US"; empty = auto-detect
    tts_voice: str = "Kore"
    tts_style: Optional[str] = "Warm, clear and unhurried, like a patient tutor talking one-on-one."
    speech_api_version: str = "v1beta"

    # Web server (Phase 1).
    host: str = "127.0.0.1"
    port: int = 8000

    database_url: str = "sqlite:///./data/socratic.db"
    storage_dir: str = "./data/storage"

    def model_for(self, role: Role) -> Optional[str]:
        return getattr(self, f"{role}_model")

    def provider_for(self, role: Role) -> str:
        return getattr(self, f"{role}_provider") or self.llm_provider

    def thinking_for(self, role: Role) -> Optional[ThinkingLevel]:
        return getattr(self, f"{role}_thinking_level") or self.thinking_level


@lru_cache
def get_settings() -> Settings:
    return Settings()
