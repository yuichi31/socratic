"""History hygiene: whole-turn trimming and image stripping.

A *turn* is one user message plus every assistant and tool message up to the
next user message. Only whole turns are ever dropped, so a tool call is never
separated from its result and a thought-signature chain is never split.
"""

from __future__ import annotations

from typing import Sequence

from backend.llm.schemas import CanonicalMessage, ImagePart

DEFAULT_MAX_TURNS = 8


def group_turns(messages: Sequence[CanonicalMessage]) -> list[list[CanonicalMessage]]:
    turns: list[list[CanonicalMessage]] = []
    for message in messages:
        if message.role == "user" or not turns:
            turns.append([message])
        else:
            turns[-1].append(message)
    return turns


def strip_images(message: CanonicalMessage) -> CanonicalMessage:
    """Copy of ``message`` with image bytes replaced by a text placeholder.

    ``provider_metadata`` on every part is kept as is.
    """
    if not any(isinstance(p, ImagePart) and p.data is not None for p in message.parts):
        return message.model_copy(deep=True)
    parts = []
    for p in message.parts:
        if isinstance(p, ImagePart) and p.data is not None:
            parts.append(
                p.model_copy(
                    update={"data": None, "placeholder": p.placeholder or f"[{p.label or 'image'} (removed)]"},
                    deep=True,
                )
            )
        else:
            parts.append(p.model_copy(deep=True))
    return message.model_copy(update={"parts": parts})


def trim_and_sanitize_turns(
    messages: Sequence[CanonicalMessage], max_turns: int = DEFAULT_MAX_TURNS
) -> list[CanonicalMessage]:
    """Keep the last ``max_turns`` whole turns; strip images from all but the last turn.

    Never mutates its input.
    """
    if max_turns < 1:
        raise ValueError("max_turns must be >= 1")
    turns = group_turns(messages)[-max_turns:]
    out: list[CanonicalMessage] = []
    for i, turn in enumerate(turns):
        current = i == len(turns) - 1
        for message in turn:
            out.append(message.model_copy(deep=True) if current else strip_images(message))
    return out
