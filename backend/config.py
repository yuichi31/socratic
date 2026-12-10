"""Application settings.

Role-to-model mappings live here and nowhere else. Model fields default to
None on purpose: a role with no model configured fails loudly when it is
used, instead of silently falling back to a hardcoded model name.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict

Role = Literal["teacher_fast", "assessor_fast", "qa_vision", "deep_grader", "scribe_fast", "author"]
ROLES: tuple[Role, ...] = ("teacher_fast", "assessor_fast", "qa_vision", "deep_grader", "scribe_fast", "author")

# assessor_fast classifies the student's answer before the teacher replies
# (step 1 of a SOCRATIC_PROBE turn). It blocks the reply, so it should be the
# fastest model that classifies reliably. Unset, it falls back to the teacher's
# model and thinking level. Measured 2026-12-09: Flash-Lite at "minimal" took
# 0.77 s vs 1.9 s for Hydrogen at "low", same accuracy on 8 test answers.
# author writes generated slides (HTML + SVG); unset, it borrows the teacher's model.
FALLBACK_ROLE: dict[str, Role] = {"assessor_fast": "teacher_fast", "author": "teacher_fast"}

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
    assessor_fast_model: Optional[str] = None
    author_model: Optional[str] = None
    qa_vision_model: Optional[str] = None
    deep_grader_model: Optional[str] = None
    scribe_fast_model: Optional[str] = None

    teacher_fast_provider: Optional[str] = None
    assessor_fast_provider: Optional[str] = None
    author_provider: Optional[str] = None
    qa_vision_provider: Optional[str] = None
    deep_grader_provider: Optional[str] = None
    scribe_fast_provider: Optional[str] = None

    # Thinking level for every role unless a role overrides it. None = the
    # model's own default (high on Gemini 4, which is slow and costly for voice).
    thinking_level: Optional[ThinkingLevel] = "medium"
    teacher_fast_thinking_level: Optional[ThinkingLevel] = None
    assessor_fast_thinking_level: Optional[ThinkingLevel] = None
    author_thinking_level: Optional[ThinkingLevel] = None
    qa_vision_thinking_level: Optional[ThinkingLevel] = None
    deep_grader_thinking_level: Optional[ThinkingLevel] = None
    scribe_fast_thinking_level: Optional[ThinkingLevel] = None

    # Resilience. A call that times out or hits a rate limit / server error is
    # retried with backoff, at most model_max_retries times. Timeouts are per
    # attempt; for streamed calls they bound each wait (first token, then gaps).
    teacher_fast_timeout_s: float = 45
    assessor_fast_timeout_s: float = 20
    author_timeout_s: float = 180
    qa_vision_timeout_s: float = 60
    deep_grader_timeout_s: float = 240  # also plans whole lectures (one long structured call)
    scribe_fast_timeout_s: float = 60
    model_max_retries: int = 2

    # Speech (Phase 1). Same GEMINI_API_KEY; the speech models need the v1beta API.
    stt_provider: str = "gemini"
    tts_provider: str = "gemini"
    stt_model: Optional[str] = None
    tts_model: Optional[str] = None
    stt_language: Optional[str] = None  # BCP-47, e.g. "en-US"; empty = auto-detect
    tts_voice: str = "Orus"
    tts_style: Optional[str] = "Firm, crisp, and briskly paced, like a sharp professor lecturing cleanly without rambling."
    speech_api_version: str = "v1beta"
    stt_timeout_s: float = 30
    tts_timeout_s: float = 30

    # Web server (Phase 1).
    host: str = "127.0.0.1"
    port: int = 8000

    # Deck generation renders slides in a headless Chrome / Edge. Found automatically;
    # set this to the browser's path if it is installed somewhere unusual.
    slide_browser: Optional[str] = None

    database_url: str = "sqlite:///./data/socratic.db"
    storage_dir: str = "./data/storage"

    def _effective(self, role: Role) -> Role:
        """The role whose model settings apply: a role with no model of its own
        borrows its fallback's model, provider and thinking level."""
        if getattr(self, f"{role}_model") is None and role in FALLBACK_ROLE:
            return FALLBACK_ROLE[role]
        return role

    def model_for(self, role: Role) -> Optional[str]:
        return getattr(self, f"{self._effective(role)}_model")

    def provider_for(self, role: Role) -> str:
        return getattr(self, f"{self._effective(role)}_provider") or self.llm_provider

    def thinking_for(self, role: Role) -> Optional[ThinkingLevel]:
        return getattr(self, f"{self._effective(role)}_thinking_level") or self.thinking_level

    def timeout_for(self, role: Role) -> float:
        return getattr(self, f"{role}_timeout_s")


@lru_cache
def get_settings() -> Settings:
    return Settings()
