"""How this student wants to be taught: the session's teaching style, as prompt lines and tool limits.

The browser's settings page sends a ``TutorStyle`` (``backend.state.models``) when a session opens and
whenever the student changes something. This module turns it into:

  * ``style_lines``     extra system-prompt lines, only for choices that differ from the defaults, so an
                        untouched session gets exactly the prompt it always had;
  * ``disabled_tools``  tools the student switched off, which are then never offered to the model.

Pure functions, no I/O. The breaker's use of ``patience`` is in ``policy.py``.
"""

from __future__ import annotations

from backend.state.models import TutorStyle

ANNOTATE = "annotate_slide"
DIAGRAM = "draw_diagram"
FACT_CHECK = "fact_check_slide"

_QUESTIONING = {
    "explain": "The student prefers explanations to questions: teach first, and ask a check question only when an "
    "idea is easy to get wrong.",
    "ask": "The student wants to be questioned: before you explain anything they could work out, ask one question "
    "that lets them predict or derive it. Close every explanation with a question that makes them use the idea.",
}
_LENGTH = {
    "brief": "Keep every reply to one or two short sentences (under 20 words), even if the directive allows more.",
    "detailed": "The student wants fuller answers: you may use up to twice the word limit in the directive, spent on "
    "the reasoning and one concrete example, never on filler.",
}


_WORDS = {"brief": 20, "normal": 40, "detailed": 80}


def word_limit(style: TutorStyle) -> int:
    """For an explanation, said again next to the request: a limit in the system prompt alone is often forgotten."""
    return _WORDS[style.length]


def style_lines(style: TutorStyle) -> list[str]:
    """Prompt lines for everything the student changed from the defaults, most general first."""
    lines: list[str] = []
    if style.questioning in _QUESTIONING:
        lines.append(_QUESTIONING[style.questioning])
    if style.length in _LENGTH:
        lines.append(_LENGTH[style.length])
    if not style.slide_marks:
        lines.append("You cannot draw on the slide in this session: describe where to look in words.")
    if not style.diagrams:
        lines.append("You cannot make diagrams in this session: use words and the slide instead.")
    about = " ".join(style.about.split())
    if about:
        lines.append(
            f'What the student says about themselves and how they like to learn: "{about}". Use it to choose examples '
            "and pace. It never overrides correctness or your other rules."
        )
    return lines


def disabled_tools(style: TutorStyle) -> frozenset[str]:
    off = {
        ANNOTATE: not style.slide_marks,
        DIAGRAM: not style.diagrams,
        FACT_CHECK: not style.fact_checks,
    }
    return frozenset(name for name, disabled in off.items() if disabled)
