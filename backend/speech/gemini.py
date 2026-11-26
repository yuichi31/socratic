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
"""

from __future__ import annotations

from typing import AsyncIterator, Optional, Sequence

from google import genai
from google.genai import types

from backend.speech.audio import rate_from_mime, split_wav
from backend.speech.base import AudioChunk, SpeechError, STTProvider, Transcript, TTSProvider

DEFAULT_TTS_RATE = 24000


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
    def __init__(self, client: genai.Client, model: str, default_language_codes: Sequence[str] = ()) -> None:
        self.client, self.model = client, model
        self.default_language_codes = list(default_language_codes)

    async def transcribe(
        self,
        audio: bytes,
        mime_type: str,
        *,
        custom_vocabulary: Optional[Sequence[str]] = None,
        language_codes: Optional[Sequence[str]] = None,
    ) -> Transcript:
        config = transcription_config(custom_vocabulary, language_codes or self.default_language_codes)
        try:
            response = await self.client.aio.models.generate_content(
                model=self.model,
                contents=[types.Part.from_bytes(data=audio, mime_type=mime_type)],
                config=config,
            )
        except Exception as exc:
            raise SpeechError(f"transcription failed: {exc}") from exc
        return Transcript(text=(response.text or "").strip())


class GeminiTTS(TTSProvider):
    def __init__(self, client: genai.Client, model: str, voice: str, default_style: Optional[str] = None) -> None:
        self.client, self.model, self.voice, self.default_style = client, model, voice, default_style

    async def synthesize(self, text: str, *, style: Optional[str] = None) -> AsyncIterator[AudioChunk]:
        contents, config = tts_request(text, style or self.default_style, self.voice)
        try:
            stream = await self.client.aio.models.generate_content_stream(
                model=self.model, contents=contents, config=config
            )
            async for chunk in stream:
                audio = audio_from_chunk(chunk)
                if audio is not None:
                    yield audio
        except SpeechError:
            raise
        except Exception as exc:
            raise SpeechError(f"speech synthesis failed: {exc}") from exc
