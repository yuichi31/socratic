"""Deterministic offline provider.

Driven by a script of responses, consumed in order. Every request is recorded
(deep-copied) so tests and mock evals can assert on exactly what was sent:
messages, system directive, tool list and tool_choice.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Optional, Sequence, Union

from backend.llm.providers.base import BaseLLMProvider, ProviderError
from backend.llm.schemas import (
    CanonicalMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolChoice,
    ToolDefinition,
)


@dataclass
class RecordedRequest:
    model: str
    messages: list[CanonicalMessage]
    system: Optional[str]
    tools: list[ToolDefinition]
    tool_choice: ToolChoice
    response_schema: Optional[dict[str, Any]] = None

    @property
    def tool_names(self) -> list[str]:
        return [t.name for t in self.tools]


ScriptItem = Union[ModelResponse, Callable[[RecordedRequest], ModelResponse]]


@dataclass
class MockProvider(BaseLLMProvider):
    script: list[ScriptItem] = field(default_factory=list)
    requests: list[RecordedRequest] = field(default_factory=list)
    name: str = "mock"

    def generate(
        self,
        *,
        model: str,
        messages: Sequence[CanonicalMessage],
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        response_schema: Optional[dict[str, Any]] = None,
    ) -> ModelResponse:
        req = RecordedRequest(
            model=model,
            messages=[m.model_copy(deep=True) for m in messages],
            system=system,
            tools=list(tools or []),
            tool_choice=tool_choice,
            response_schema=response_schema,
        )
        self.requests.append(req)
        if not self.script:
            raise ProviderError(f"MockProvider script exhausted at request #{len(self.requests)}")
        item = self.script.pop(0)
        response = item(req) if callable(item) else item
        return response.model_copy(deep=True)

    def push(self, *items: ScriptItem) -> "MockProvider":
        self.script.extend(items)
        return self


def reply(text: str, *, provider_metadata: Optional[dict] = None) -> ModelResponse:
    return ModelResponse(
        message=CanonicalMessage(
            role="assistant", parts=[TextPart(text=text, provider_metadata=provider_metadata)]
        ),
        finish_reason="STOP",
    )


def tool_call(name: str, text: Optional[str] = None, /, **arguments: Any) -> ModelResponse:
    parts: list = []
    if text:
        parts.append(TextPart(text=text))
    parts.append(ToolCallPart(id=f"call_{uuid.uuid4().hex[:8]}", name=name, arguments=arguments))
    return ModelResponse(message=CanonicalMessage(role="assistant", parts=parts), finish_reason="STOP")
