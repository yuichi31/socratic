"""Gemini adapter (google-genai SDK). The only module that imports the SDK.

Thought signatures: Gemini 3 returns an encrypted ``thought_signature`` on
function-call parts (and sometimes on text parts) and rejects the next request
with a 400 if it is missing. Because we rebuild history ourselves, every
signature is copied into ``provider_metadata["gemini"]["thought_signature"]``
(base64) and restored, byte for byte, on the matching part when history is
sent back. Parts that carry only a signature are kept as empty TextParts.

Function-call ids: Gemini may or may not return an id. Canonical ToolCallParts
always get an id; the native one (or None) is kept in
``provider_metadata["gemini"]["id"]`` and is the only id ever sent back.
"""

from __future__ import annotations

import base64
import uuid
from typing import Any, AsyncIterator, Optional, Sequence

from google import genai
from google.genai import types

from backend.llm.providers.base import BaseLLMProvider, ProviderError
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ImagePart,
    ModelResponse,
    StreamEvent,
    TextDelta,
    TextPart,
    ToolCallPart,
    ToolChoice,
    ToolDefinition,
    ToolResultPart,
)

NS = "gemini"


def _meta(meta: Optional[dict]) -> dict:
    return (meta or {}).get(NS, {}) if meta else {}


def _signature_bytes(meta: Optional[dict]) -> Optional[bytes]:
    sig = _meta(meta).get("thought_signature")
    return base64.b64decode(sig) if sig else None


def _metadata_from(signature: Optional[bytes], **extra: Any) -> Optional[dict]:
    payload: dict[str, Any] = {k: v for k, v in extra.items() if v is not None}
    if signature:
        payload["thought_signature"] = base64.b64encode(signature).decode("ascii")
    return {NS: payload} if payload else None


# canonical -> Gemini


def to_gemini_contents(messages: Sequence[CanonicalMessage]) -> list[types.Content]:
    native_ids = {
        p.id: _meta(p.provider_metadata).get("id") for m in messages for p in m.tool_calls
    }
    contents: list[types.Content] = []
    for message in messages:
        role = "model" if message.role == "assistant" else "user"
        parts: list[types.Part] = []
        for p in message.parts:
            sig = _signature_bytes(p.provider_metadata)
            if isinstance(p, TextPart):
                parts.append(types.Part(text=p.text, thought_signature=sig))
            elif isinstance(p, ImagePart):
                if p.data is None:
                    parts.append(types.Part(text=p.placeholder or "[image removed]", thought_signature=sig))
                else:
                    if p.label:
                        parts.append(types.Part(text=f"[{p.label}]"))
                    parts.append(
                        types.Part(
                            inline_data=types.Blob(data=p.data, mime_type=p.mime_type),
                            thought_signature=sig,
                        )
                    )
            elif isinstance(p, ToolCallPart):
                parts.append(
                    types.Part(
                        function_call=types.FunctionCall(
                            name=p.name, args=p.arguments, id=_meta(p.provider_metadata).get("id")
                        ),
                        thought_signature=sig,
                    )
                )
            elif isinstance(p, ToolResultPart):
                parts.append(
                    types.Part(
                        function_response=types.FunctionResponse(
                            name=p.name, response=p.result, id=native_ids.get(p.call_id)
                        )
                    )
                )
        if not parts:
            continue
        if contents and contents[-1].role == role:
            contents[-1].parts.extend(parts)  # Gemini expects alternating roles
        else:
            contents.append(types.Content(role=role, parts=parts))
    return contents


def tool_config_for(tool_choice: ToolChoice) -> types.ToolConfig:
    if isinstance(tool_choice, ForcedTool):
        fcc = types.FunctionCallingConfig(mode="ANY", allowed_function_names=[tool_choice.name])
    elif tool_choice == "none":
        fcc = types.FunctionCallingConfig(mode="NONE")
    elif tool_choice == "auto":
        fcc = types.FunctionCallingConfig(mode="AUTO")
    else:
        raise ValueError(f"unknown tool_choice: {tool_choice!r}")
    return types.ToolConfig(function_calling_config=fcc)


def build_config(
    *,
    system: Optional[str],
    tools: Optional[Sequence[ToolDefinition]],
    tool_choice: ToolChoice,
    response_schema: Optional[dict[str, Any]],
    thinking_level: Optional[str] = None,
) -> types.GenerateContentConfig:
    kwargs: dict[str, Any] = {
        "automatic_function_calling": types.AutomaticFunctionCallingConfig(disable=True),
    }
    if thinking_level:
        kwargs["thinking_config"] = types.ThinkingConfig(thinking_level=thinking_level.upper())
    if system:
        kwargs["system_instruction"] = system
    if tools:
        kwargs["tools"] = [
            types.Tool(
                function_declarations=[
                    types.FunctionDeclaration(
                        name=t.name, description=t.description, parameters_json_schema=t.parameters
                    )
                    for t in tools
                ]
            )
        ]
        kwargs["tool_config"] = tool_config_for(tool_choice)
    elif isinstance(tool_choice, ForcedTool):
        raise ValueError(f"tool_choice forces {tool_choice.name!r} but no tools were given")
    if response_schema is not None:
        kwargs["response_mime_type"] = "application/json"
        kwargs["response_json_schema"] = response_schema
    return types.GenerateContentConfig(**kwargs)


# Gemini -> canonical


def from_gemini_content(content: Optional[types.Content]) -> CanonicalMessage:
    parts: list = []
    for p in (content.parts if content and content.parts else []):
        sig = p.thought_signature
        if p.function_call is not None:
            fc = p.function_call
            parts.append(
                ToolCallPart(
                    id=fc.id or f"call_{uuid.uuid4().hex[:12]}",
                    name=fc.name or "",
                    arguments=dict(fc.args or {}),
                    provider_metadata=_metadata_from(sig, id=fc.id),
                )
            )
        elif p.thought:
            # Thought summaries are never spoken. Keep only a signature, if any.
            if sig:
                parts.append(TextPart(text="", provider_metadata=_metadata_from(sig)))
        elif p.text is not None:
            parts.append(TextPart(text=p.text, provider_metadata=_metadata_from(sig)))
        elif p.inline_data is not None and p.inline_data.data is not None:
            parts.append(
                ImagePart(
                    data=p.inline_data.data,
                    mime_type=p.inline_data.mime_type or "image/png",
                    provider_metadata=_metadata_from(sig),
                )
            )
        elif sig:
            parts.append(TextPart(text="", provider_metadata=_metadata_from(sig)))
    return CanonicalMessage(role="assistant", parts=parts)


def from_gemini_response(response: types.GenerateContentResponse) -> ModelResponse:
    if not response.candidates:
        feedback = getattr(response, "prompt_feedback", None)
        raise ProviderError(f"Gemini returned no candidates (prompt_feedback={feedback})")
    candidate = response.candidates[0]
    usage = response.usage_metadata.model_dump(exclude_none=True) if response.usage_metadata else None
    finish = candidate.finish_reason.value if candidate.finish_reason is not None else None
    return ModelResponse(message=from_gemini_content(candidate.content), finish_reason=finish, usage=usage)


def make_gemini_client(api_key: Optional[str], api_version: Optional[str] = None) -> genai.Client:
    """One place that constructs google-genai clients (LLM and speech share it)."""
    if not api_key:
        raise ProviderError("GEMINI_API_KEY is not set")
    http_options = types.HttpOptions(api_version=api_version) if api_version else None
    return genai.Client(api_key=api_key, http_options=http_options)


class GeminiProvider(BaseLLMProvider):
    name = "gemini"

    def __init__(self, api_key: Optional[str] = None, client: Optional[genai.Client] = None) -> None:
        self.client = client or make_gemini_client(api_key)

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
    ) -> ModelResponse:
        config = build_config(
            system=system,
            tools=tools,
            tool_choice=tool_choice,
            response_schema=response_schema,
            thinking_level=thinking_level,
        )
        response = await self.client.aio.models.generate_content(
            model=model, contents=to_gemini_contents(messages), config=config
        )
        return from_gemini_response(response)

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
        """Yield text as it arrives, then the complete message.

        Parts are kept exactly as Gemini sent them, chunk by chunk (no merging),
        so a thought signature stays on the part it arrived with.
        """
        config = build_config(
            system=system, tools=tools, tool_choice=tool_choice, response_schema=None, thinking_level=thinking_level
        )
        chunks = await self.client.aio.models.generate_content_stream(
            model=model, contents=to_gemini_contents(messages), config=config
        )
        parts: list = []
        finish: Optional[str] = None
        usage: Optional[dict] = None
        async for chunk in chunks:
            if chunk.usage_metadata:
                usage = chunk.usage_metadata.model_dump(exclude_none=True)
            if not chunk.candidates:
                continue
            candidate = chunk.candidates[0]
            if candidate.finish_reason is not None:
                finish = candidate.finish_reason.value
            for part in from_gemini_content(candidate.content).parts:
                parts.append(part)
                if isinstance(part, TextPart) and part.text:
                    yield TextDelta(text=part.text)
        yield ModelResponse(
            message=CanonicalMessage(role="assistant", parts=parts), finish_reason=finish, usage=usage
        )
