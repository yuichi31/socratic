"""Deterministic offline provider for tests and mock evals.

Driven by a script of responses, consumed in order, one per call. Every
request is recorded (deep-copied) so tests can assert on exactly what was
sent: messages, system directive, tool list and tool_choice.

``stream`` replays a scripted response word by word as TextDelta events;
``chunk_delay`` (seconds) slows it down so cancellation can be tested.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable, Optional, Sequence, Union

from backend.llm.providers.base import BaseLLMProvider, ProviderError
from backend.llm.schemas import (
    CanonicalMessage,
    ModelResponse,
    StreamEvent,
    TextDelta,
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
    streamed: bool = False
    thinking_level: Optional[str] = None
    grounded: bool = False
    code_execution: bool = False

    @property
    def tool_names(self) -> list[str]:
        return [t.name for t in self.tools]


ScriptItem = Union[ModelResponse, Callable[[RecordedRequest], ModelResponse]]


@dataclass
class MockProvider(BaseLLMProvider):
    script: list[ScriptItem] = field(default_factory=list)
    requests: list[RecordedRequest] = field(default_factory=list)
    chunk_delay: float = 0.0
    name: str = "mock"

    def _next(self, req: RecordedRequest) -> ModelResponse:
        self.requests.append(req)
        if not self.script:
            raise ProviderError(f"MockProvider script exhausted at request #{len(self.requests)}")
        item = self.script.pop(0)
        response = item(req) if callable(item) else item
        return response.model_copy(deep=True)

    @staticmethod
    def _record(
        model, messages, system, tools, tool_choice, response_schema=None, streamed=False, thinking_level=None,
        grounded=False, code_execution=False,
    ) -> RecordedRequest:
        return RecordedRequest(
            model=model,
            messages=[m.model_copy(deep=True) for m in messages],
            system=system,
            tools=list(tools or []),
            tool_choice=tool_choice,
            response_schema=response_schema,
            streamed=streamed,
            thinking_level=thinking_level,
            grounded=grounded,
            code_execution=code_execution,
        )

    async def generate(
        self,
        *,
        model: str,
        messages: Sequence[CanonicalMessage],
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        response_schema: Optional[dict[str, Any]] = None,
        thinking_level: Optional[str] = None,
        grounded: bool = False,
        code_execution: bool = False,
    ) -> ModelResponse:
        return self._next(
            self._record(
                model, messages, system, tools, tool_choice, response_schema,
                thinking_level=thinking_level, grounded=grounded, code_execution=code_execution,
            )
        )

    async def stream(
        self,
        *,
        model: str,
        messages: Sequence[CanonicalMessage],
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        thinking_level: Optional[str] = None,
    ) -> AsyncIterator[StreamEvent]:
        response = self._next(
            self._record(model, messages, system, tools, tool_choice, streamed=True, thinking_level=thinking_level)
        )
        for piece in re.findall(r"\S+\s*", response.text):
            if self.chunk_delay:
                await asyncio.sleep(self.chunk_delay)
            yield TextDelta(text=piece)
        yield response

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
