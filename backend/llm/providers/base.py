from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, AsyncIterator, Optional, Sequence

from backend.llm.schemas import (
    CanonicalMessage,
    ModelResponse,
    StreamEvent,
    TextDelta,
    ToolChoice,
    ToolDefinition,
)


class ProviderError(RuntimeError):
    pass


class BaseLLMProvider(ABC):
    """Translates canonical messages to one vendor's API and back.

    ``tool_choice``: "auto" (model decides), "none" (no tool calls) or
    ``ForcedTool(name)`` (must call exactly that tool).
    ``response_schema``: JSON schema for a structured (JSON) text reply.
    ``thinking_level``: canonical reasoning effort ("minimal" | "low" |
    "medium" | "high"), or None for the model's default.

    ``stream`` yields TextDelta events as text arrives, then one final
    ModelResponse with the complete message. The default implementation
    makes one non-streaming call; providers override it for real streaming.
    """

    name: str = "base"

    @abstractmethod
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
    ) -> ModelResponse: ...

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
        response = await self.generate(
            model=model,
            messages=messages,
            system=system,
            tools=tools,
            tool_choice=tool_choice,
            thinking_level=thinking_level,
        )
        if response.text:
            yield TextDelta(text=response.text)
        yield response
