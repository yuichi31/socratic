"""Build the configured speech adapters. Add a vendor by adding a branch here
plus one adapter module implementing STTProvider / TTSProvider."""

from __future__ import annotations

from backend.config import Settings
from backend.speech.base import SpeechError, STTProvider, TTSProvider


def _require(value, env_name: str):
    if not value:
        raise SpeechError(f"{env_name} is not set (see .env.example)")
    return value


def build_stt(settings: Settings) -> STTProvider:
    if settings.stt_provider == "gemini":
        from backend.llm.providers.gemini import make_gemini_client
        from backend.speech.gemini import GeminiSTT

        client = make_gemini_client(_require(settings.gemini_api_key, "GEMINI_API_KEY"), settings.speech_api_version)
        languages = [settings.stt_language] if settings.stt_language else []
        return GeminiSTT(client, _require(settings.stt_model, "STT_MODEL"), languages, timeout_s=settings.stt_timeout_s)
    raise SpeechError(f"unknown STT_PROVIDER {settings.stt_provider!r}")


def build_tts(settings: Settings) -> TTSProvider:
    if settings.tts_provider == "gemini":
        from backend.llm.providers.gemini import make_gemini_client
        from backend.speech.gemini import GeminiTTS

        client = make_gemini_client(_require(settings.gemini_api_key, "GEMINI_API_KEY"), settings.speech_api_version)
        return GeminiTTS(
            client, _require(settings.tts_model, "TTS_MODEL"), settings.tts_voice, settings.tts_style,
            timeout_s=settings.tts_timeout_s,
        )
    raise SpeechError(f"unknown TTS_PROVIDER {settings.tts_provider!r}")
