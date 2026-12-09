"""Who a model call is for, carried implicitly through async code.

The router records every call, but it doesn't know which session, turn or
feature made it. Callers tag their scope instead::

    with tag(session_id=s.session_id, turn_id=turn_id, purpose="teacher.reply"):
        await router.stream(...)

Tags nest (inner values win) and follow asyncio tasks created inside the
scope, so background jobs inherit the session they were dispatched from.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator, Optional

_TAGS: ContextVar[dict[str, Optional[str]]] = ContextVar("telemetry_tags", default={})

FIELDS = ("session_id", "project_id", "turn_id", "purpose")


@contextmanager
def tag(**fields: Optional[str]) -> Iterator[None]:
    unknown = set(fields) - set(FIELDS)
    if unknown:
        raise ValueError(f"unknown telemetry tags: {sorted(unknown)}")
    token = _TAGS.set({**_TAGS.get(), **{k: v for k, v in fields.items() if v is not None}})
    try:
        yield
    finally:
        _TAGS.reset(token)


def current() -> dict[str, Optional[str]]:
    return dict(_TAGS.get())
