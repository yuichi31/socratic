"""Small PCM/WAV helpers shared by speech adapters (stdlib only)."""

from __future__ import annotations

import re
import struct
from typing import Optional

from backend.speech.base import SpeechError

_RATE = re.compile(r"rate=(\d+)", re.IGNORECASE)


def rate_from_mime(mime_type: Optional[str], default: int) -> int:
    """'audio/L16;codec=pcm;rate=24000' -> 24000."""
    match = _RATE.search(mime_type or "")
    return int(match.group(1)) if match else default


def split_wav(data: bytes) -> tuple[bytes, int]:
    """Return (pcm, sample_rate) from a 16-bit mono PCM WAV file."""
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise SpeechError("not a WAV file")
    pos, rate, pcm = 12, None, None
    while pos + 8 <= len(data):
        chunk_id, size = data[pos : pos + 4], struct.unpack("<I", data[pos + 4 : pos + 8])[0]
        body = data[pos + 8 : pos + 8 + size]
        if chunk_id == b"fmt ":
            fmt, channels, rate, _, _, bits = struct.unpack("<HHIIHH", body[:16])
            if fmt != 1 or channels != 1 or bits != 16:
                raise SpeechError(f"unsupported WAV format (fmt={fmt}, channels={channels}, bits={bits})")
        elif chunk_id == b"data":
            pcm = body
        pos += 8 + size + (size % 2)
    if rate is None or pcm is None:
        raise SpeechError("WAV file missing fmt or data chunk")
    return pcm, rate


def make_wav(pcm: bytes, sample_rate: int) -> bytes:
    """Wrap s16le mono PCM in a WAV header."""
    return (
        b"RIFF"
        + struct.pack("<I", 36 + len(pcm))
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, sample_rate * 2, 2, 16)
        + b"data"
        + struct.pack("<I", len(pcm))
        + pcm
    )
