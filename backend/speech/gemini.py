"""Gemini speech adapters (google-genai SDK).

STT: ``gemini-3.5-transcribe`` via ``generate_content`` with the utterance as
inline audio and an ``AudioTranscriptionConfig`` (custom vocabulary, language
codes). The transcript is ``response.text``.

TTS: ``gemini-3.8-flash-lite-tts`` via ``generate_content_stream``. The text is
a verbatim transcript; delivery cues go in ``parts[].speech_metadata.style``,
because the 3.8 TTS models may read inline directions aloud. Streaming returns
headerless 16-bit PCM (``audio/L16;codec=pcm;rate=24000``). A WAV header, if
one ever appears, is stripped.

Both use a client created with ``api_version="v1beta"`` (SPEECH_API_VERSION).

Transient failures (429, 5xx, timeouts) are retried: STT up to twice, TTS
only before any audio has been produced (so a sentence is never spoken twice).
"""

from __future__ import annotations

import asyncio
from typing import AsyncIterator, Optional, Sequence

from google import genai
from google.genai import types

from backend.llm.providers.base import QuotaExhaustedError, TransientProviderError
from backend.llm.providers.gemini import tokens_from, translate_error
from backend.speech.audio import rate_from_mime, split_wav
from backend.speech.base import AudioChunk, SpeechError, STTProvider, Transcript, TTSProvider

DEFAULT_TTS_RATE = 24000
MAX_RETRIES = 2
RETRY_DELAYS = (0.5, 1.5)


def speech_error(what: str, exc: BaseException) -> SpeechError:
    translated = translate_error(exc)
    if isinstance(translated, QuotaExhaustedError):
        return SpeechError(f"{what} is out of free allowance for today")
    return SpeechError(f"{what} failed: {translated}", retryable=isinstance(translated, TransientProviderError))


def transcription_config(
    custom_vocabulary: Optional[Sequence[str]], language_codes: Optional[Sequence[str]]
) -> types.GenerateContentConfig:
    kwargs = {}
    if custom_vocabulary:
        kwargs["custom_vocabulary"] = list(custom_vocabulary)
    if language_codes:
        kwargs["language_codes"] = list(language_codes)
    return types.GenerateContentConfig(audio_transcription_config=types.AudioTranscriptionConfig(**kwargs))


def tts_request(text: str, style: Optional[str], voice: str) -> tuple[list[types.Content], types.GenerateContentConfig]:
    part = types.Part(text=text, speech_metadata=types.SpeechMetadata(style=style) if style else None)
    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(voice_config=types.VoiceConfig(voice=voice)),
    )
    return [types.Content(role="user", parts=[part])], config


def audio_from_chunk(chunk: types.GenerateContentResponse) -> Optional[AudioChunk]:
    """Pull PCM out of one streamed response chunk (some chunks carry no audio)."""
    for candidate in chunk.candidates or []:
        for part in (candidate.content.parts if candidate.content and candidate.content.parts else []):
            blob = part.inline_data
            if blob is None or not blob.data:
                continue
            if blob.data[:4] == b"RIFF":
                pcm, rate = split_wav(blob.data)
                return AudioChunk(pcm, rate)
            return AudioChunk(blob.data, rate_from_mime(blob.mime_type, DEFAULT_TTS_RATE))
    return None


class GeminiSTT(STTProvider):
    def __init__(
        self,
        client: genai.Client,
        model: str,
        default_language_codes: Sequence[str] = (),
        *,
        timeout_s: float = 30.0,
    ) -> None:
        self.client, self.model = client, model
        self.default_language_codes = list(default_language_codes)
        self.timeout_s = timeout_s

    async def transcribe(
        self,
        audio: bytes,
        mime_type: str,
        *,
        custom_vocabulary: Optional[Sequence[str]] = None,
        language_codes: Optional[Sequence[str]] = None,
    ) -> Transcript:
        config = transcription_config(custom_vocabulary, language_codes or self.default_language_codes)
        for attempt in range(MAX_RETRIES + 1):
            try:
                response = await asyncio.wait_for(
                    self.client.aio.models.generate_content(
                        model=self.model,
                        contents=[types.Part.from_bytes(data=audio, mime_type=mime_type)],
                        config=config,
                    ),
                    self.timeout_s,
                )
                break
            except Exception as exc:
                error = speech_error("transcription", exc)
                if not error.retryable or attempt == MAX_RETRIES:
                    raise error from exc
                await asyncio.sleep(RETRY_DELAYS[attempt])
        return Transcript(text=(response.text or "").strip(), tokens=tokens_from(response.usage_metadata))

    async def warm(self) -> None:
        await _warm(self.client, self.model)


async def _warm(client: genai.Client, model: str) -> None:
    await client.aio.models.get(model=model)


class GeminiTTS(TTSProvider):
    def __init__(
        self,
        client: genai.Client,
        model: str,
        voice: str,
        default_style: Optional[str] = None,
        *,
        timeout_s: float = 30.0,
    ) -> None:
        self.client, self.model, self.voice, self.default_style = client, model, voice, default_style
        self.timeout_s = timeout_s

    async def warm(self) -> None:
        await _warm(self.client, self.model)

    async def synthesize(
        self, text: str, *, style: Optional[str] = None, voice: Optional[str] = None
    ) -> AsyncIterator[AudioChunk]:
        contents, config = tts_request(text, style or self.default_style, voice or self.voice)
        produced = False
        for attempt in range(MAX_RETRIES + 1):
            events = None
            try:
                stream = await asyncio.wait_for(
                    self.client.aio.models.generate_content_stream(
                        model=self.model, contents=contents, config=config
                    ),
                    self.timeout_s,
                )
                events = stream.__aiter__()
                while True:
                    try:
                        chunk = await asyncio.wait_for(events.__anext__(), self.timeout_s)
                    except StopAsyncIteration:
                        break
                    audio = audio_from_chunk(chunk)
                    if audio is not None:
                        produced = True
                        yield audio
                return
            except Exception as exc:
                error = speech_error("speech synthesis", exc)
                if produced or not error.retryable or attempt == MAX_RETRIES:
                    raise error from exc
                await asyncio.sleep(RETRY_DELAYS[attempt])
            finally:
                aclose = getattr(events, "aclose", None)
                if aclose is not None:
                    try:
                        await aclose()
                    except Exception:  # pragma: no cover - best effort cleanup
                        pass
