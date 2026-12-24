"""Application settings.

Role-to-model mappings live here and nowhere else. Model fields default to
None on purpose: a role with no model configured fails loudly when it is
used, instead of silently falling back to a hardcoded model name.

Model profiles (applied once, in ``Settings.apply_model_profile``):
  * ``expensive``  the .env values and the paid key, untouched;
  * ``free``       cheap profile + a free-tier key: the free key for every call,
                   each role keeps its model unless it has no free tier, and
                   free-tier limits make decks gentler (fewer parallel slides,
                   more retries);
  * ``cheap``      cheap profile without a free key: ``cheap_model`` for every
                   Gemini text role.
``Settings.profile`` reports which one is in force.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal, Optional

from pydantic import AliasChoices, Field, PrivateAttr, model_validator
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

# The profile in force: "free" and "cheap" are the cheap profile with or
# without a free-tier key; "expensive" is the configured production models.
ModelProfile = Literal["free", "cheap", "expensive"]

# Models with no free tier: in free mode a role configured with one of these
# uses Settings.free_fallback_model instead, so the free key still works.
NO_FREE_TIER = frozenset({"gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "gemini-3.1-pro-preview"})

# Cheap and free profiles call the assessor with "minimal": it blocks speech.
CHEAP_ASSESSOR_THINKING: ThinkingLevel = "minimal"
# Free-tier rate limits are low: fewer slides in flight, and more retries
# (per-minute 429s clear after a backoff). Used only when not set explicitly.
FREE_MODE_DECK_PARALLEL = 2
FREE_MODE_MAX_RETRIES = 5


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    llm_provider: str = "gemini"
    gemini_api_key: Optional[str] = None
    # Either name is accepted in .env (GEMINI_API_KEY_FREE or GEMINI_FREE_API_KEY).
    gemini_free_api_key: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("GEMINI_API_KEY_FREE", "GEMINI_FREE_API_KEY"),
    )

    # Requested profile: "cheap" (default) or "expensive". The launch flags set this;
    # a free-tier key turns the cheap profile into "free" (see Settings.profile).
    model_profile: Literal["cheap", "expensive"] = "cheap"
    cheap_model: str = "gemini-3.5-flash-lite"
    cheap_thinking_level: ThinkingLevel = "low"
    free_fallback_model: str = "gemini-4-hydrogen"
    # Free limits are per model, so when one is used up for the day the next takes over. Comma-separated, tried after cheap_model.
    free_stand_ins: str = "gemini-3.1-flash-lite"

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

    # Slides of one deck written at once (free-tier mode lowers this unless set).
    deck_parallel: int = 5

    # Speak the first sentence at once and the rest of the reply as one more request, instead of one request
    # per sentence. Free mode turns this on: the free tier allows only a few speech requests a minute.
    speech_batching: bool = False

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

    # The configured (expensive) model of each role, kept for display once the cheap profile replaces them.
    _expensive_models: dict[str, str] = PrivateAttr(default_factory=dict)

    @model_validator(mode="after")
    def apply_model_profile(self) -> "Settings":
        """Applies the profile in one place, so every reader of the settings sees the same models.
        Roles on another provider (``mock`` in tests) are never changed."""
        self._expensive_models = {role: model for role in ROLES if (model := self.model_for(role))}
        if self.model_profile == "expensive":
            return self
        if self.gemini_free_api_key:
            self._apply_free_tier()
        else:
            self._apply_cheap()
        return self

    def _apply_cheap(self) -> None:
        for role in ROLES:
            if self.provider_for(role) == "gemini" and self.model_for(role):
                setattr(self, f"{role}_model", self.cheap_model)
                thinking = CHEAP_ASSESSOR_THINKING if role == "assessor_fast" else self.cheap_thinking_level
                setattr(self, f"{role}_thinking_level", thinking)

    def _apply_free_tier(self) -> None:
        self.gemini_api_key = self.gemini_free_api_key
        for role in ROLES:
            if self.provider_for(role) == "gemini" and self.model_for(role) in NO_FREE_TIER:
                # Keep the thinking level the role had: its own fallback chain would otherwise change it.
                thinking = self.thinking_for(role)
                setattr(self, f"{role}_model", self.free_fallback_model)
                setattr(self, f"{role}_thinking_level", thinking)
        if "deck_parallel" not in self.model_fields_set:
            self.deck_parallel = FREE_MODE_DECK_PARALLEL
        if "model_max_retries" not in self.model_fields_set:
            self.model_max_retries = FREE_MODE_MAX_RETRIES
        if "speech_batching" not in self.model_fields_set:
            self.speech_batching = True

    @property
    def profile(self) -> ModelProfile:
        """The profile in force: a free-tier key makes the cheap profile "free"."""
        if self.model_profile == "expensive":
            return "expensive"
        return "free" if self.gemini_free_api_key else "cheap"

    def stand_ins_for(self, model: str) -> list[str]:
        """The models to use, in order, while ``model`` is out of free-tier allowance. Limits are per model, and the
        cheap one's is far larger. None outside free mode: paid keys have no such limits, and switching silently would
        change what the user is paying for."""
        if not self.free_tier:
            return []
        return [m for m in dict.fromkeys([self.cheap_model, *(m.strip() for m in self.free_stand_ins.split(","))]) if m and m != model]

    @property
    def free_tier(self) -> bool:
        """True when calls go on the free tier, so they cost nothing to the user."""
        return self.profile == "free"

    @property
    def expensive_models(self) -> dict[str, str]:
        """Role -> the model configured in .env (what the expensive profile uses)."""
        return dict(self._expensive_models)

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
