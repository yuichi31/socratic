"""Dynamic cadence controller and curated voice catalog for Gemini TTS."""

from __future__ import annotations

from typing import Optional

VOICES: tuple[tuple[str, str], ...] = (
    ("Orus", "Firm, crisp male professor"),
    ("Charon", "Calm, clear male lecturer"),
    ("Sadaltager", "Deep, authoritative male lecturer"),
    ("Puck", "Upbeat male mentor"),
    ("Fenrir", "Lively, engaging male professor"),
    ("Kore", "Warm, clear female tutor"),
)

VALID_VOICES: frozenset[str] = frozenset(name for name, _ in VOICES)

CADENCE_STYLES: dict[str, str] = {
    "brisk": "Firm, crisp, and briskly paced, like a sharp professor lecturing cleanly without rambling.",
    "measured": "Calm, steady, and articulate, pausing slightly on key equations or definitions.",
    "probing": "Inquisitive, direct, and concise, with slight upward curiosity on the question.",
    "corrective": "Candid, grounded, and firm without being harsh, emphasizing the exact correction clearly.",
    "confirming": "Crisp, approving, and upbeat, keeping momentum moving forward.",
    "emphatic": "Focused, energetic, and emphatic, stressing the core takeaway clearly.",
}

_DIRECTIVE_CADENCE: dict[str, str] = {
    "CALIBRATE": "brisk",
    "EXPLAIN": "brisk",
    "SOCRATIC_PROBE": "probing",
    "PROBE_NARROW": "corrective",
    "EXPLAIN_DIRECT": "measured",
    "CONFIRM": "confirming",
    "WHITEBOARD_CRITIQUE": "corrective",
    "ASSIGNMENT_DEBRIEF": "measured",
}


def default_cadence(directive: str, depth: Optional[str] = None) -> str:
    if directive == "EXPLAIN" and depth == "math":
        return "measured"
    return _DIRECTIVE_CADENCE.get(directive, "brisk")


def style_for_cadence(cadence: Optional[str], fallback: Optional[str] = None) -> str:
    if cadence and cadence in CADENCE_STYLES:
        return CADENCE_STYLES[cadence]
    return fallback or CADENCE_STYLES["brisk"]


def strip_cadence_tag(text: str) -> tuple[Optional[str], str]:
    """Extract and strip a leading ``[cadence]`` tag if valid."""
    stripped = text.lstrip()
    if stripped.startswith("[") and "]" in stripped[:22]:
        end = stripped.index("]")
        token = stripped[1:end].strip().lower()
        if token in CADENCE_STYLES:
            return token, stripped[end + 1 :].lstrip(" \t")
    return None, text


class CadenceParser:
    """Streaming parser that inspects only the opening bytes for a ``[cadence]`` tag."""

    def __init__(self) -> None:
        self.cadence: Optional[str] = None
        self._deciding = True
        self._trim_space = False
        self._buf = ""

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        if self._trim_space:
            self._trim_space = False
            delta = delta.lstrip(" \t")
            if not delta:
                return ""
        if not self._deciding:
            return delta

        self._buf += delta
        stripped = self._buf.lstrip()
        if not stripped:
            return ""
        if not stripped.startswith("["):
            self._deciding = False
            out, self._buf = self._buf, ""
            return out
        if "]" in stripped:
            end = stripped.index("]")
            token = stripped[1:end].strip().lower()
            rest = stripped[end + 1 :]
            self._deciding = False
            raw, self._buf = self._buf, ""
            if token in CADENCE_STYLES:
                self.cadence = token
                if rest:
                    return rest[1:] if rest.startswith((" ", "\t")) else rest
                self._trim_space = True
                return ""
            return raw
        if len(stripped) > 20 or "\n" in stripped:
            self._deciding = False
            out, self._buf = self._buf, ""
            return out
        return ""

    def flush(self) -> str:
        self._deciding = False
        self._trim_space = False
        out, self._buf = self._buf, ""
        return out
