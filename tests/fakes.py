"""Test doubles for the speech interfaces (tests only; the app has none)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Optional, Sequence

from backend.speech.base import AudioChunk, SpeechError, STTProvider, Transcript, TTSProvider

RATE = 24000
MS_PER_WORD = 300  # fake speech pace


@dataclass
class FakeSTT(STTProvider):
    text: str = "why is decode slow?"
    calls: list = field(default_factory=list)
    fail: bool = False

    async def transcribe(self, audio: bytes, mime_type: str, *, custom_vocabulary: Optional[Sequence[str]] = None,
                         language_codes: Optional[Sequence[str]] = None) -> Transcript:
        self.calls.append((audio, mime_type))
        if self.fail:
            raise SpeechError("GEMINI_API_KEY is not set")
        return Transcript(self.text)


@dataclass
class FakeTTS(TTSProvider):
    """Emits silence whose length is proportional to the word count."""

    delay: float = 0.0
    fail: bool = False
    spoken: list = field(default_factory=list)
    styles: list = field(default_factory=list)
    voices: list = field(default_factory=list)

    async def synthesize(self, text: str, *, style: Optional[str] = None, voice: Optional[str] = None):
        if self.fail:
            raise SpeechError("TTS down")
        self.spoken.append(text)
        self.styles.append(style)
        self.voices.append(voice)
        samples = int(RATE * MS_PER_WORD / 1000) * len(text.split())
        for _ in range(2):  # two chunks per sentence
            if self.delay:
                await asyncio.sleep(self.delay)
            yield AudioChunk(b"\x00\x00" * (samples // 2), RATE)
