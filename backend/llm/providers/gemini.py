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

Errors: SDK and HTTP errors are translated (``translate_error``) into
``TransientProviderError`` (429, 5xx, timeouts: the router retries these) or
``ProviderError`` (everything else, e.g. 400 bad request, 402 billing).
"""

from __future__ import annotations

import base64
import re
import uuid
from typing import Any, AsyncIterator, Optional, Sequence

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from backend.llm.providers.base import (
    BaseLLMProvider, ProviderError, QuotaExhaustedError, RateLimitedError, TransientProviderError,
)
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ImagePart,
    ModelResponse,
    Source,
    StreamEvent,
    TextDelta,
    TextPart,
    TokenUsage,
    ToolCallPart,
    ToolChoice,
    ToolDefinition,
    ToolResultPart,
)

RETRYABLE_CODES = frozenset({408, 429, 500, 502, 503, 504})
_NON_RETRYABLE_429_MARKERS = (
    "spending cap",
    "spend cap",
    "billing",
    "monthly",
    "exceeded your current quota",
    "limit: 0",
)
# A burst limit clears by itself within a minute, but its message also says "check your plan and billing".
_PER_MINUTE_429_MARKERS = ("per minute", "perminute")
_PER_DAY_429_MARKERS = ("per day", "perday")
_RETRY_IN = re.compile(r"retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s")


def _retry_after(message: str) -> Optional[float]:
    """Seconds from Gemini's "Please retry in 14h43m45.27s"."""
    match = _RETRY_IN.search(message.lower())
    if match is None:
        return None
    hours, minutes, seconds = match.groups()
    return int(hours or 0) * 3600 + int(minutes or 0) * 60 + float(seconds)


def _translate_429(message: str) -> ProviderError:
    text = message.lower()
    if "limit: 0" not in text:  # zero means the model isn't on this plan at all
        if any(marker in text for marker in _PER_MINUTE_429_MARKERS):
            return RateLimitedError(message, retry_after=_retry_after(message))
        if any(marker in text for marker in _PER_DAY_429_MARKERS):
            return QuotaExhaustedError(message, retry_after=_retry_after(message))
    if any(marker in text for marker in _NON_RETRYABLE_429_MARKERS):
        return ProviderError(
            f"{message} (raise your spend cap in Google AI Studio / Cloud Billing, or switch to a cheaper model in .env)")
    return RateLimitedError(message, retry_after=_retry_after(message))


def translate_error(exc: BaseException) -> ProviderError:
    """Map an SDK / transport exception to the canonical error types."""
    if isinstance(exc, ProviderError):
        return exc
    if isinstance(exc, genai_errors.APIError):
        message = f"Gemini {exc.code} {exc.status or ''}: {getattr(exc, 'message', None) or exc}".strip()
        if exc.code == 402:
            message += " (top up prepaid credits in AI Studio -> Billing)"
            return ProviderError(message)
        if exc.code == 429:
            return _translate_429(message)
        cls = TransientProviderError if exc.code in RETRYABLE_CODES else ProviderError
        return cls(message)
    if _is_transport_error(exc):
        return TransientProviderError(f"Gemini connection problem: {type(exc).__name__}: {exc}")
    return ProviderError(f"Gemini call failed: {type(exc).__name__}: {exc}")


_TRANSPORT_ERROR_NAMES = ("Timeout", "NetworkError", "ConnectError", "ReadError", "RemoteProtocolError")


def _is_transport_error(exc: BaseException) -> bool:
    """httpx / httpx2 timeouts and dropped connections (matched by class name,
    because the SDK depends on httpx or httpx2 depending on the Python version)."""
    names = [cls.__name__ for cls in type(exc).__mro__]
    return isinstance(exc, (TimeoutError, ConnectionError)) or any(
        marker in name for name in names for marker in _TRANSPORT_ERROR_NAMES
    )


def tokens_from(usage: Optional[types.GenerateContentResponseUsageMetadata]) -> Optional[TokenUsage]:
    if usage is None:
        return None
    return TokenUsage(
        input_tokens=(usage.prompt_token_count or 0) + (usage.tool_use_prompt_token_count or 0),
        output_tokens=usage.candidates_token_count or 0,
        thinking_tokens=usage.thoughts_token_count or 0,
        cached_tokens=usage.cached_content_token_count or 0,
    )


def grounding_from(candidate: Optional[types.Candidate]) -> tuple[list[Source], list[str]]:
    meta = candidate.grounding_metadata if candidate is not None else None
    if meta is None:
        return [], []
    sources, seen = [], set()
    for chunk in meta.grounding_chunks or []:
        web = chunk.web
        if web is None or not web.uri or web.uri in seen:
            continue
        seen.add(web.uri)
        sources.append(Source(title=web.title or web.domain or web.uri, url=web.uri))
    return sources, list(meta.web_search_queries or [])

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
    grounded: bool = False,
    code_execution: bool = False,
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
    if grounded:
        if tools:
            raise ValueError("grounded calls take no function tools")
        kwargs["tools"] = [types.Tool(google_search=types.GoogleSearch())]
    if code_execution:
        if tools:
            raise ValueError("code execution calls take no function tools")
        # Appended, not replaced: a grounded call may run code too.
        kwargs.setdefault("tools", []).append(types.Tool(code_execution=types.ToolCodeExecution()))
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


def code_runs_from(content: Optional[types.Content]) -> int:
    """Count the programs the model wrote and ran. Their code and output are not kept in the message."""
    if content is None or not content.parts:
        return 0
    return sum(1 for p in content.parts if p.executable_code is not None)


def from_gemini_response(response: types.GenerateContentResponse) -> ModelResponse:
    if not response.candidates:
        feedback = getattr(response, "prompt_feedback", None)
        raise ProviderError(f"Gemini returned no candidates (prompt_feedback={feedback})")
    candidate = response.candidates[0]
    usage = response.usage_metadata.model_dump(exclude_none=True) if response.usage_metadata else None
    finish = candidate.finish_reason.value if candidate.finish_reason is not None else None
    sources, queries = grounding_from(candidate)
    return ModelResponse(
        message=from_gemini_content(candidate.content), finish_reason=finish, usage=usage,
        tokens=tokens_from(response.usage_metadata), sources=sources, search_queries=queries,
        code_runs=code_runs_from(candidate.content),
    )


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
        grounded: bool = False,
        code_execution: bool = False,
    ) -> ModelResponse:
        config = build_config(
            system=system,
            tools=tools,
            tool_choice=tool_choice,
            response_schema=response_schema,
            thinking_level=thinking_level,
            grounded=grounded,
            code_execution=code_execution,
        )
        try:
            response = await self.client.aio.models.generate_content(
                model=model, contents=to_gemini_contents(messages), config=config
            )
        except Exception as exc:
            raise translate_error(exc) from exc
        return from_gemini_response(response)

    async def warm(self, model: str) -> None:
        # A metadata lookup: free, and it leaves a pooled HTTPS connection open.
        await self.client.aio.models.get(model=model)

    async def aclose(self) -> None:
        await self.client.aio.aclose()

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
        parts: list = []
        finish: Optional[str] = None
        usage_meta: Optional[types.GenerateContentResponseUsageMetadata] = None
        try:
            chunks = await self.client.aio.models.generate_content_stream(
                model=model, contents=to_gemini_contents(messages), config=config
            )
            async for chunk in chunks:
                if chunk.usage_metadata:
                    usage_meta = chunk.usage_metadata
                if not chunk.candidates:
                    continue
                candidate = chunk.candidates[0]
                if candidate.finish_reason is not None:
                    finish = candidate.finish_reason.value
                for part in from_gemini_content(candidate.content).parts:
                    parts.append(part)
                    if isinstance(part, TextPart) and part.text:
                        yield TextDelta(text=part.text)
        except Exception as exc:
            raise translate_error(exc) from exc
        yield ModelResponse(
            message=CanonicalMessage(role="assistant", parts=parts), finish_reason=finish,
            usage=usage_meta.model_dump(exclude_none=True) if usage_meta else None, tokens=tokens_from(usage_meta),
        )
