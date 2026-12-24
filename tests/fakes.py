"""Test doubles for the speech interfaces, and a quick way to make a project (tests only)."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from typing import Optional, Sequence

from backend.speech.base import AudioChunk, SpeechError, STTProvider, Transcript, TTSProvider


def pdf_bytes(pages: Sequence[str]) -> bytes:
    import io

    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for text in pages:
        c.drawString(72, 700, text)
        c.showPage()
    c.save()
    return buf.getvalue()


def upload_project(client, pages: Sequence[str], name: str = "Deck.pdf") -> str:
    """Upload a text PDF through the API and return the new project id."""
    r = client.post("/api/projects", files={"file": (name, pdf_bytes(pages), "application/pdf")})
    assert r.status_code == 201, r.text
    return r.json()["project_id"]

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


def slide_json(headline: str, **rest) -> str:
    """What a slide author returns: a spec with one plain figure, unless ``rest`` says otherwise."""
    return json.dumps({"headline": headline, "notes": [], "ask": "",
                       "figure": {"type": "points", "items": [{"title": "One thing to keep"}]}, **rest})


def drawn_text(page: str) -> str:
    """The part of a slide's page that is about this slide: its footer and its spec, without the engine and its fonts."""
    head, _, rest = page.partition('<script type="application/json"')
    return head.rpartition("</style>")[2] + rest.partition("</script>")[0] if rest else page
