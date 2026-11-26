"""Split streamed reply text into sentences for sentence-by-sentence TTS.

Speech starts as soon as the first sentence is complete instead of waiting for
the whole reply. Very short sentences ("Yes.") are joined to the next one,
because each TTS request has fixed latency and one-word clips sound choppy.
"""

from __future__ import annotations

import re

MIN_SENTENCE_CHARS = 20

# Sentence end: terminal punctuation (plus closing quotes/brackets), then whitespace.
_BOUNDARY = re.compile(r"[.!?]+[\"')\]]*\s+")
# Tokens that end in a period but don't end a sentence.
_ABBREVIATIONS = {"e.g.", "i.e.", "etc.", "vs.", "dr.", "mr.", "mrs.", "ms.", "fig.", "approx.", "no."}


class SentenceSplitter:
    def __init__(self, min_chars: int = MIN_SENTENCE_CHARS) -> None:
        self.min_chars = min_chars
        self._buffer = ""

    def feed(self, text: str) -> list[str]:
        """Add streamed text; return any sentences that are now complete."""
        self._buffer += text
        out: list[str] = []
        start = 0
        for match in _BOUNDARY.finditer(self._buffer):
            end = match.end()
            candidate = self._buffer[start:end].strip()
            last_word = candidate.rsplit(maxsplit=1)[-1].lower() if candidate else ""
            if last_word in _ABBREVIATIONS or len(candidate) < self.min_chars:
                continue  # keep accumulating into the next sentence
            out.append(candidate)
            start = end
        self._buffer = self._buffer[start:]
        return out

    def flush(self) -> list[str]:
        """Return whatever is left (end of a reply step)."""
        rest, self._buffer = self._buffer.strip(), ""
        return [rest] if rest else []
