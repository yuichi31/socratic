"""Single entry point for every LLM call: role -> (provider, model).

On top of routing, every call gets:
  * the role's thinking level (``Settings.thinking_for``);
  * a per-attempt timeout (``Settings.timeout_for``);
  * retries with jittered backoff on ``TransientProviderError`` and timeouts
    (``Settings.model_max_retries``). A stream is only retried if it failed
    before yielding anything, so text is never duplicated;
  * on the free tier, a stand-in while a model is out of allowance (``Settings.stand_ins_for``): for the rest
    of the day once its daily quota is gone, and for a conversation also through a per-minute limit, because
    the student would otherwise sit and wait. The same when a model is overloaded or silent twice in a row: free
    calls are the first to be turned away then, and it can last for hours;
  * a telemetry record (tokens, cost, latency, attempts), when a
    ``UsageRecorder`` is attached. Session / turn / purpose come from
    ``backend.telemetry.tag`` scopes set by the caller.
"""

from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Any, AsyncIterator, Awaitable, Callable, Optional, Sequence

from backend.config import ROLES, Role, Settings, ThinkingLevel
from backend.llm.providers.base import (
    BaseLLMProvider, ProviderError, QuotaExhaustedError, RateLimitedError, TransientProviderError,
)
from backend.llm.schemas import (
    CanonicalMessage,
    ModelResponse,
    StreamEvent,
    TextDelta,
    ToolChoice,
    ToolDefinition,
)
from backend.telemetry.recorder import CallOutcome, UsageRecorder

log = logging.getLogger(__name__)

DEFAULT_QUOTA_PAUSE_S = 3600.0  # when the vendor doesn't say how long a daily quota needs
DEFAULT_BURST_PAUSE_S = 60.0
OVERLOAD_TRIES = 2  # failures in a row before a stand-in takes over
OVERLOAD_PAUSE_S = 300.0


class RoutingError(ProviderError):
    pass


class ModelCallError(ProviderError):
    """A call still failed after its retries. ``retryable`` means trying again later may work."""

    def __init__(self, message: str, *, retryable: bool) -> None:
        super().__init__(message)
        self.retryable = retryable


BACKGROUND_ROLES = frozenset({"author", "deep_grader", "qa_vision", "scribe_fast"})  # nobody waits on their next word
MAX_RATE_PAUSE_S = 70.0


def pause_seconds(role: Role, error: ProviderError, attempt: int) -> float:
    """How long to wait before trying again. A full minute's allowance comes back when the vendor says it does: work in
    the background waits for that instead of using up its retries on calls that can't succeed."""
    ready = getattr(error, "retry_after", None) if isinstance(error, RateLimitedError) else None
    if ready is not None and role in BACKGROUND_ROLES:
        return min(ready + random.uniform(0.5, 3.0), MAX_RATE_PAUSE_S)
    return backoff_seconds(attempt)


def backoff_seconds(attempt: int) -> float:
    """Delay before retry number ``attempt`` (1-based): ~0.6 s, ~1.2 s, ~2.4 s ... capped at 8 s."""
    return min(0.6 * 2 ** (attempt - 1), 8.0) + random.uniform(0, 0.3)


class ModelRouter:
    def __init__(
        self,
        settings: Settings,
        providers: Optional[dict[str, BaseLLMProvider]] = None,
        *,
        recorder: Optional[UsageRecorder] = None,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
    ) -> None:
        self.settings = settings
        self.recorder = recorder
        self._providers: dict[str, BaseLLMProvider] = dict(providers or {})
        self._sleep = sleep
        self._resting: dict[str, float] = {}  # model -> monotonic time its allowance is back

    def resolve(self, role: Role) -> tuple[BaseLLMProvider, str]:
        if role not in ROLES:
            raise RoutingError(f"unknown role: {role!r}")
        model = self.settings.model_for(role)
        if not model:
            raise RoutingError(f"no model configured for role {role!r} (set {role.upper()}_MODEL)")
        if self._is_resting(model):
            model = self._stand_in(model) or model
        return self._provider(self.settings.provider_for(role)), model

    def _thinking(self, role: Role, model: str) -> ThinkingLevel:
        """A last-resort stand-in answers a conversation without thinking first: the small ones sometimes send their
        thoughts as the reply."""
        if role not in BACKGROUND_ROLES and model in self.settings.stand_ins_for(self.settings.cheap_model):
            return "minimal"
        return self.settings.thinking_for(role)

    def _is_resting(self, model: str) -> bool:
        return self._resting.get(model, 0.0) > time.monotonic()

    def _stand_in(self, model: str) -> Optional[str]:
        return next((m for m in self.settings.stand_ins_for(model) if not self._is_resting(m)), None)

    def _rest(self, model: str, error: ProviderError, default_s: float, why: str = "out of free allowance") -> bool:
        """Take ``model`` out of use until its allowance returns. False when nothing can stand in for it."""
        stand_in = self._stand_in(model)
        if stand_in is None:
            return False
        pause = getattr(error, "retry_after", None) or default_s
        self._resting[model] = time.monotonic() + pause
        log.warning("%s is %s; using %s for %.0f s", model, why, stand_in, pause)
        return True

    def _overloaded(self, model: str, error: ProviderError, attempts: int) -> bool:
        """Turned away or left waiting again: let a stand-in take over, when there is one."""
        return attempts >= OVERLOAD_TRIES and not isinstance(error, RateLimitedError) and self._rest(model, error, OVERLOAD_PAUSE_S, "not answering")

    def _provider(self, name: str) -> BaseLLMProvider:
        if name not in self._providers:
            if name == "gemini":
                from backend.llm.providers.gemini import GeminiProvider

                self._providers[name] = GeminiProvider(api_key=self.settings.gemini_api_key)
            else:
                raise RoutingError(f"provider {name!r} is not registered")
        return self._providers[name]

    async def aclose(self) -> None:
        """Close every provider's connections (scripts and evals that own their event loop)."""
        for provider in self._providers.values():
            await provider.aclose()

    async def warm(self, role: Role) -> None:
        """Best-effort: open the role's connection before the first turn."""
        provider, model = self.resolve(role)
        await provider.warm(model)

    async def generate(
        self,
        role: Role,
        messages: Sequence[CanonicalMessage],
        *,
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        response_schema: Optional[dict[str, Any]] = None,
        grounded: bool = False,
        code_execution: bool = False,
        purpose: Optional[str] = None,
    ) -> ModelResponse:
        """``purpose`` labels the call in telemetry (e.g. "grading.short_answer")."""
        provider, model = self.resolve(role)
        timeout = self.settings.timeout_for(role)
        start, attempts = time.perf_counter(), 0
        while True:
            attempts += 1
            try:
                response = await asyncio.wait_for(
                    provider.generate(
                        model=model,
                        messages=messages,
                        system=system,
                        tools=tools,
                        tool_choice=tool_choice,
                        response_schema=response_schema,
                        thinking_level=self._thinking(role, model),
                        grounded=grounded,
                        code_execution=code_execution,
                    ),
                    timeout,
                )
            except asyncio.TimeoutError:
                error: ProviderError = TransientProviderError(f"no response within {timeout:.0f} s")
            except QuotaExhaustedError as exc:
                self._record(role, model, start, attempts, purpose, ok=False, error=str(exc))
                if not self._rest(model, exc, DEFAULT_QUOTA_PAUSE_S):
                    raise
                provider, model = self.resolve(role)
                continue
            except TransientProviderError as exc:
                error = exc
            except asyncio.CancelledError:
                self._record(role, model, start, attempts, purpose, ok=True, error="cancelled")
                raise
            except Exception as exc:
                self._record(role, model, start, attempts, purpose, ok=False, error=str(exc))
                raise
            else:
                self._record(
                    role, model, start, attempts, purpose,
                    tokens=response.tokens, search_queries=len(response.search_queries),
                )
                return response
            if self._overloaded(model, error, attempts):
                self._record(role, model, start, attempts, purpose, ok=False, error=str(error))
                (provider, model), attempts = self.resolve(role), 0
                continue
            if attempts > self.settings.model_max_retries:
                raise self._give_up(role, model, start, attempts, purpose, error)
            await self._sleep(pause_seconds(role, error, attempts))

    async def stream(
        self,
        role: Role,
        messages: Sequence[CanonicalMessage],
        *,
        system: Optional[str] = None,
        tools: Optional[Sequence[ToolDefinition]] = None,
        tool_choice: ToolChoice = "auto",
        purpose: Optional[str] = None,
    ) -> AsyncIterator[StreamEvent]:
        provider, model = self.resolve(role)
        timeout = self.settings.timeout_for(role)
        start, attempts = time.perf_counter(), 0
        while True:
            attempts += 1
            yielded, first_token_ms, final = False, None, None
            events = provider.stream(
                model=model,
                messages=messages,
                system=system,
                tools=tools,
                tool_choice=tool_choice,
                thinking_level=self._thinking(role, model),
            ).__aiter__()
            try:
                while True:
                    try:
                        event = await asyncio.wait_for(events.__anext__(), timeout)
                    except StopAsyncIteration:
                        break
                    if isinstance(event, TextDelta) and first_token_ms is None:
                        first_token_ms = (time.perf_counter() - start) * 1000
                    if isinstance(event, ModelResponse):
                        final = event
                    yielded = True
                    yield event
            except asyncio.TimeoutError:
                error: ProviderError = TransientProviderError(f"stream stalled for {timeout:.0f} s")
            except (QuotaExhaustedError, RateLimitedError) as exc:
                burst = isinstance(exc, RateLimitedError)
                if yielded or not self._rest(model, exc, DEFAULT_BURST_PAUSE_S if burst else DEFAULT_QUOTA_PAUSE_S):
                    if not burst:
                        self._record(role, model, start, attempts, purpose, ok=False, error=str(exc),
                                     first_token_ms=first_token_ms)
                        raise
                    error = exc
                else:
                    self._record(role, model, start, attempts, purpose, ok=False, error=str(exc))
                    provider, model = self.resolve(role)
                    continue
            except TransientProviderError as exc:
                error = exc
            except (asyncio.CancelledError, GeneratorExit):
                self._record(
                    role, model, start, attempts, purpose, ok=True, error="cancelled", first_token_ms=first_token_ms
                )
                raise
            except Exception as exc:
                self._record(
                    role, model, start, attempts, purpose, ok=False, error=str(exc), first_token_ms=first_token_ms
                )
                raise
            else:
                self._record(
                    role, model, start, attempts, purpose, first_token_ms=first_token_ms,
                    tokens=final.tokens if final else None,
                )
                return
            finally:
                aclose = getattr(events, "aclose", None)
                if aclose is not None:
                    try:
                        await aclose()
                    except Exception:  # pragma: no cover - best effort cleanup
                        pass
            if not yielded and self._overloaded(model, error, attempts):
                self._record(role, model, start, attempts, purpose, ok=False, error=str(error))
                (provider, model), attempts = self.resolve(role), 0
                continue
            if yielded or attempts > self.settings.model_max_retries:
                raise self._give_up(role, model, start, attempts, purpose, error, first_token_ms)
            await self._sleep(backoff_seconds(attempts))

    # helpers

    def _give_up(
        self, role: str, model: str, start: float, attempts: int, purpose: Optional[str], error: ProviderError,
        first_token_ms: Optional[float] = None,
    ) -> ModelCallError:
        self._record(role, model, start, attempts, purpose, ok=False, error=str(error), first_token_ms=first_token_ms)
        tries = f"{attempts} attempt{'s' if attempts > 1 else ''}"
        return ModelCallError(f"{role} ({model}) failed after {tries}: {error}", retryable=True)

    def _record(
        self, role: str, model: str, start: float, attempts: int, purpose: Optional[str], **fields
    ) -> None:
        if self.recorder is None:
            return
        self.recorder.record_call(
            CallOutcome(role=role, model=model, latency_ms=(time.perf_counter() - start) * 1000, attempts=attempts,
                        purpose=purpose, **fields)
        )
