"""Metering wrappers for the speech interfaces (decorators, same interface).

STT tokens come from the vendor when reported. TTS tokens are estimated from
the text length (input) and the audio length at 25 tokens/second (output),
and flagged ``estimated``.
"""

from __future__ import annotations

import time
from typing import AsyncIterator, Optional, Sequence

from backend.llm.schemas import TokenUsage
from backend.speech.base import AudioChunk, STTProvider, Transcript, TTSProvider
from backend.telemetry.pricing import AUDIO_TOKENS_PER_SECOND
from backend.telemetry.recorder import CallOutcome, UsageRecorder


class MeteredSTT(STTProvider):
    def __init__(self, inner: STTProvider, recorder: UsageRecorder, model: str) -> None:
        self.inner, self.recorder, self.model = inner, recorder, model

    async def transcribe(
        self,
        audio: bytes,
        mime_type: str,
        *,
        custom_vocabulary: Optional[Sequence[str]] = None,
        language_codes: Optional[Sequence[str]] = None,
    ) -> Transcript:
        start = time.perf_counter()
        try:
            transcript = await self.inner.transcribe(
                audio, mime_type, custom_vocabulary=custom_vocabulary, language_codes=language_codes
            )
        except Exception as exc:
            self._record(start, ok=False, error=str(exc))
            raise
        self._record(start, tokens=transcript.tokens)
        return transcript

    async def warm(self) -> None:
        await self.inner.warm()

    def _record(self, start: float, **fields) -> None:
        self.recorder.record_call(
            CallOutcome(role="stt", model=self.model, latency_ms=(time.perf_counter() - start) * 1000, **fields)
        )


class MeteredTTS(TTSProvider):
    def __init__(self, inner: TTSProvider, recorder: UsageRecorder, model: str) -> None:
        self.inner, self.recorder, self.model = inner, recorder, model

    async def warm(self) -> None:
        await self.inner.warm()

    async def synthesize(
        self, text: str, *, style: Optional[str] = None, voice: Optional[str] = None
    ) -> AsyncIterator[AudioChunk]:
        start, first, seconds = time.perf_counter(), None, 0.0
        ok, error = True, None
        try:
            kwargs = {"voice": voice} if voice is not None else {}
            async for chunk in self.inner.synthesize(text, style=style, **kwargs):
                if first is None:
                    first = (time.perf_counter() - start) * 1000
                seconds += chunk.duration_ms / 1000
                yield chunk
        except Exception as exc:
            ok, error = False, str(exc)
            raise
        finally:
            tokens = None
            if ok or seconds > 0:
                tokens = TokenUsage(
                    input_tokens=max(len(text) // 4, 1) + (len(style) // 4 if style else 0),
                    output_tokens=round(seconds * AUDIO_TOKENS_PER_SECOND),
                )
            self.recorder.record_call(
                CallOutcome(role="tts", model=self.model, latency_ms=(time.perf_counter() - start) * 1000, ok=ok,
                            error=error, first_token_ms=first, tokens=tokens, estimated=True)
            )
