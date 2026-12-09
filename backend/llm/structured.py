"""Ask a model for JSON and validate it into a Pydantic model.

Schemas are hand-written, flat JSON Schema (no $ref), the subset every
provider's structured-output mode accepts. The parsed result is then
validated by the Pydantic model, which is the real contract. One retry tells
the model what was wrong.
"""

from __future__ import annotations

import json
from typing import Any, Sequence, TypeVar

from pydantic import BaseModel, ValidationError

from backend.config import Role
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, TextPart

T = TypeVar("T", bound=BaseModel)
MAX_ATTEMPTS = 2


class StructuredOutputError(RuntimeError):
    pass


async def generate_json(
    router: ModelRouter,
    role: Role,
    parts: Sequence[Any],
    schema: dict[str, Any],
    model: type[T],
    *,
    system: str | None = None,
    purpose: str | None = None,
) -> T:
    """``parts`` are canonical parts for one user message (text and images).
    ``purpose`` labels the call in telemetry."""
    messages = [CanonicalMessage(role="user", parts=list(parts))]
    last_error = ""
    for _ in range(MAX_ATTEMPTS):
        response = await router.generate(role, messages, system=system, response_schema=schema, purpose=purpose)
        raw = response.text.strip()
        try:
            return model.model_validate(json.loads(raw))
        except (json.JSONDecodeError, ValidationError) as exc:
            last_error = str(exc)[:800]
            messages = messages + [
                response.message,
                CanonicalMessage(
                    role="user",
                    parts=[TextPart(text=f"That JSON was invalid: {last_error}\nReturn corrected JSON only.")],
                ),
            ]
    raise StructuredOutputError(f"{role} returned invalid JSON twice: {last_error}")
