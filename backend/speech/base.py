"""Speech interfaces. The voice pipeline only ever sees these.

Audio convention everywhere past this boundary: raw PCM, signed 16-bit
little-endian, mono, at ``AudioChunk.sample_rate``. Adapters convert whatever
their vendor returns into that.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import AsyncIterator, Optional, Sequence

from backend.llm.schemas import TokenUsage


class SpeechError(RuntimeError):
    """A speech call failed. ``retryable``: rate limit, server error or timeout."""

    def __init__(self, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class Transcript:
    text: str
    language_code: Optional[str] = None
    tokens: Optional[TokenUsage] = None  # as reported by the vendor, when it reports them


@dataclass(frozen=True)
class AudioChunk:
    pcm: bytes  # s16le mono
    sample_rate: int

    @property
    def duration_ms(self) -> float:
        return len(self.pcm) / 2 / self.sample_rate * 1000


class STTProvider(ABC):
    """Speech-to-text for one finished utterance (the browser's VAD decides when it ends)."""

    @abstractmethod
    async def transcribe(
        self,
        audio: bytes,
        mime_type: str,
        *,
        custom_vocabulary: Optional[Sequence[str]] = None,
        language_codes: Optional[Sequence[str]] = None,
    ) -> Transcript:
        """``custom_vocabulary`` biases recognition toward terms such as
        technical words from the current slide."""

    async def warm(self) -> None:
        """Open the connection ahead of the first utterance (optional)."""


class TTSProvider(ABC):
    """Text-to-speech for one sentence, streamed as PCM chunks."""

    @abstractmethod
    def synthesize(self, text: str, *, style: Optional[str] = None, voice: Optional[str] = None) -> AsyncIterator[AudioChunk]:
        """``text`` is spoken verbatim. ``style`` carries delivery cues (tone,
        pace) out of band, so they are never read aloud."""

    async def warm(self) -> None:
        """Open the connection ahead of the first sentence (optional). Measured:
        first audio ~1.0 s on a cold connection, ~0.5 s warm."""
