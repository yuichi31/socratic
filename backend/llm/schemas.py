"""Canonical, provider-neutral message format.

Every content part carries ``provider_metadata``: an opaque dict that provider
adapters use for artifacts they need back on the next request (for Gemini 3,
the function-calling ``thought_signature``). Nothing outside a provider
adapter may read or change it, and history trimming must keep it intact.
Adapters namespace their entries, e.g. ``{"gemini": {...}}``.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field


class _Part(BaseModel):
    model_config = ConfigDict(ser_json_bytes="base64")
    provider_metadata: Optional[dict[str, Any]] = None


class TextPart(_Part):
    type: Literal["text"] = "text"
    text: str


class ImagePart(_Part):
    """An image. ``data`` is None once stripped from history; ``placeholder``
    then describes what used to be there (e.g. "[slide 4 image]")."""

    type: Literal["image"] = "image"
    data: Optional[bytes] = None
    mime_type: str = "image/png"
    label: Optional[str] = None
    placeholder: Optional[str] = None

    @property
    def stripped(self) -> bool:
        return self.data is None


class ToolCallPart(_Part):
    type: Literal["tool_call"] = "tool_call"
    id: str
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class ToolResultPart(_Part):
    type: Literal["tool_result"] = "tool_result"
    call_id: str
    name: str
    result: dict[str, Any] = Field(default_factory=dict)


Part = Annotated[Union[TextPart, ImagePart, ToolCallPart, ToolResultPart], Field(discriminator="type")]

MessageRole = Literal["user", "assistant", "tool"]


class CanonicalMessage(BaseModel):
    """One message. ``role="tool"`` messages hold ToolResultParts.

    A *turn* is one user message plus every assistant and tool message up to
    the next user message; ``turn_id`` tags every message of a turn.
    """

    model_config = ConfigDict(ser_json_bytes="base64")

    role: MessageRole
    parts: list[Part] = Field(default_factory=list)
    turn_id: Optional[str] = None
    interrupted: bool = False

    @property
    def text(self) -> str:
        return "".join(p.text for p in self.parts if isinstance(p, TextPart))

    @property
    def tool_calls(self) -> list[ToolCallPart]:
        return [p for p in self.parts if isinstance(p, ToolCallPart)]

    @property
    def images(self) -> list[ImagePart]:
        return [p for p in self.parts if isinstance(p, ImagePart)]


class ToolDefinition(BaseModel):
    name: str
    description: str
    parameters: dict[str, Any] = Field(default_factory=lambda: {"type": "object", "properties": {}})


class ForcedTool(BaseModel):
    """Force the model to call exactly this tool."""

    model_config = ConfigDict(frozen=True)
    name: str


ToolChoice = Union[Literal["auto", "none"], ForcedTool]


class TextDelta(BaseModel):
    """A piece of reply text, emitted while a streamed response is in flight."""

    text: str


class TokenUsage(BaseModel):
    """Provider-neutral token counts for one call (adapters fill this in)."""

    input_tokens: int = 0  # everything sent, including cached tokens
    output_tokens: int = 0  # visible output (text, tool calls, audio)
    thinking_tokens: int = 0  # billed as output
    cached_tokens: int = 0  # part of input_tokens served from cache


class Source(BaseModel):
    """A web page a grounded answer relied on."""

    title: str
    url: str


class ModelResponse(BaseModel):
    message: CanonicalMessage
    finish_reason: Optional[str] = None
    usage: Optional[dict[str, Any]] = None  # raw, provider-specific; for debugging only
    tokens: Optional[TokenUsage] = None
    sources: list[Source] = Field(default_factory=list)  # set when the call was grounded in web search
    search_queries: list[str] = Field(default_factory=list)
    code_runs: int = 0  # how many Python programs the model wrote and ran (code_execution calls)

    @property
    def text(self) -> str:
        return self.message.text

    @property
    def tool_calls(self) -> list[ToolCallPart]:
        return self.message.tool_calls


# What a streaming call yields: zero or more TextDelta, then exactly one
# ModelResponse holding the complete message (text, tool calls, metadata).
StreamEvent = Union[TextDelta, ModelResponse]
