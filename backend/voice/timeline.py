"""Which part of the tutor's reply did the student actually hear?

Each sentence is synthesized separately, so the server knows every sentence's
audio length. The browser reports ``spoken_ms``: how much of this turn's audio
it has actually played (silence from gaps excluded). From those two numbers,
the heard text is every sentence that finished playing, plus the share of the
current sentence's words that played (approximating speech as evenly paced
within a sentence).
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class SpokenSentence:
    seq: int
    text: str
    duration_ms: float = 0.0


@dataclass
class SpokenTimeline:
    sentences: list[SpokenSentence] = field(default_factory=list)

    def add_audio(self, seq: int, text: str, duration_ms: float) -> None:
        """Record ``duration_ms`` more audio for sentence ``seq`` (chunks arrive in order)."""
        if self.sentences and self.sentences[-1].seq == seq:
            self.sentences[-1].duration_ms += duration_ms
        else:
            self.sentences.append(SpokenSentence(seq, text, duration_ms))

    @property
    def total_ms(self) -> float:
        return sum(s.duration_ms for s in self.sentences)

    @property
    def full_text(self) -> str:
        return " ".join(s.text for s in self.sentences)

    def heard_text(self, spoken_ms: float) -> str:
        heard: list[str] = []
        elapsed = 0.0
        for sentence in self.sentences:
            if spoken_ms >= elapsed + sentence.duration_ms:
                heard.append(sentence.text)
                elapsed += sentence.duration_ms
                continue
            if sentence.duration_ms > 0 and spoken_ms > elapsed:
                words = sentence.text.split()
                share = (spoken_ms - elapsed) / sentence.duration_ms
                count = int(len(words) * share)
                if count:
                    heard.append(" ".join(words[:count]))
            break
        return " ".join(heard)
