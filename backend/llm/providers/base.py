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
    """A model call failed. Adapters raise this (or a subclass), never SDK errors."""


class TransientProviderError(ProviderError):
    """Worth retrying: rate limit (429), server error (5xx), timeout, dropped connection."""


class RateLimitedError(TransientProviderError):
    """A burst limit on this model. ``retry_after``: seconds until it clears, when the vendor says."""

    def __init__(self, message: str, *, retry_after: Optional[float] = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class QuotaExhaustedError(ProviderError):
    """This model's allowance for the day is used up. Retrying won't help; another model has its own allowance."""

    def __init__(self, message: str, *, retry_after: Optional[float] = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class BaseLLMProvider(ABC):
    """Translates canonical messages to one vendor's API and back.

    ``tool_choice``: "auto" (model decides), "none" (no tool calls) or
    ``ForcedTool(name)`` (must call exactly that tool).
    ``response_schema``: JSON schema for a structured (JSON) text reply.
    ``thinking_level``: canonical reasoning effort ("minimal" | "low" |
    "medium" | "high"), or None for the model's default.
    ``grounded``: let the model search the web (Gemini: Google Search
    grounding); the response's ``sources`` list what it used. Not combined
    with ``tools``.
    ``code_execution``: let the model write and run Python to compute its
    answer (Gemini: the code execution tool); the response's ``code_runs``
    counts the programs it ran. Not combined with ``tools``; combines with ``grounded``.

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
        grounded: bool = False,
        code_execution: bool = False,
    ) -> ModelResponse: ...

    async def warm(self, model: str) -> None:
        """Open the connection ahead of the first real call (optional; free)."""

    async def aclose(self) -> None:
        """Release connections (optional). Call before closing the event loop they were opened on."""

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
