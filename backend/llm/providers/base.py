from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Optional, Sequence

from backend.llm.schemas import CanonicalMessage, ModelResponse, ToolChoice, ToolDefinition


class ProviderError(RuntimeError):
    pass


class BaseLLMProvider(ABC):
    """Translates canonical messages to one vendor's API and back.

    ``tool_choice``: "auto" (model decides), "none" (no tool calls) or
    ``ForcedTool(name)`` (must call exactly that tool).
    ``response_schema``: JSON schema for a structured (JSON) text reply.
    """

    name: str = "base"

    @abstractmethod
    def generate(
        self,
        *,
        model: str,
        messages: Sequence[CanonicalMessage],
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        response_schema: Optional[dict[str, Any]] = None,
    ) -> ModelResponse: ...
