"""Single entry point for every LLM call: role -> (provider, model)."""

from __future__ import annotations

from typing import Any, AsyncIterator, Optional, Sequence

from backend.config import ROLES, Role, Settings
from backend.llm.providers.base import BaseLLMProvider, ProviderError
from backend.llm.schemas import CanonicalMessage, ModelResponse, StreamEvent, ToolChoice, ToolDefinition


class RoutingError(ProviderError):
    pass


class ModelRouter:
    def __init__(self, settings: Settings, providers: Optional[dict[str, BaseLLMProvider]] = None) -> None:
        self.settings = settings
        self._providers: dict[str, BaseLLMProvider] = dict(providers or {})

    def resolve(self, role: Role) -> tuple[BaseLLMProvider, str]:
        if role not in ROLES:
            raise RoutingError(f"unknown role: {role!r}")
        model = self.settings.model_for(role)
        if not model:
            raise RoutingError(f"no model configured for role {role!r} (set {role.upper()}_MODEL)")
        return self._provider(self.settings.provider_for(role)), model

    def _provider(self, name: str) -> BaseLLMProvider:
        if name not in self._providers:
            if name == "gemini":
                from backend.llm.providers.gemini import GeminiProvider

                self._providers[name] = GeminiProvider(api_key=self.settings.gemini_api_key)
            else:
                raise RoutingError(f"provider {name!r} is not registered")
        return self._providers[name]

    async def generate(
        self,
        role: Role,
        messages: Sequence[CanonicalMessage],
        *,
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        response_schema: Optional[dict[str, Any]] = None,
    ) -> ModelResponse:
        provider, model = self.resolve(role)
        return await provider.generate(
            model=model,
            messages=messages,
            system=system,
            tools=tools,
            tool_choice=tool_choice,
            response_schema=response_schema,
            thinking_level=self.settings.thinking_for(role),
        )

    async def stream(
        self,
        role: Role,
        messages: Sequence[CanonicalMessage],
        *,
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
    ) -> AsyncIterator[StreamEvent]:
        provider, model = self.resolve(role)
        async for event in provider.stream(
            model=model,
            messages=messages,
            system=system,
            tools=tools,
            tool_choice=tool_choice,
            thinking_level=self.settings.thinking_for(role),
        ):
            yield event
