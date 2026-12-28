"""Retries, timeouts, error translation, pricing and usage recording (no network)."""

import asyncio
from datetime import date

import pytest
from google.genai import errors as genai_errors

from backend.db import init_db, make_engine
from backend.llm.providers import MockProvider
from backend.llm.providers.base import ProviderError, QuotaExhaustedError, TransientProviderError
from backend.llm.providers.gemini import translate_error
from backend.llm.providers.mock import reply
from backend.llm.router import ModelCallError, ModelRouter
from backend.llm.schemas import CanonicalMessage, ModelResponse, TextPart, TokenUsage
from backend.telemetry import UsageRecorder, tag
from backend.telemetry.pricing import cost_usd, price_for

pytestmark = pytest.mark.anyio
MSG = [CanonicalMessage(role="user", parts=[TextPart(text="hi")])]


async def _no_sleep(_):
    return None


def _raise(exc):
    def item(_req):
        raise exc

    return item


@pytest.fixture
def recorder(settings):
    engine = make_engine(settings.database_url)
    init_db(engine)
    return UsageRecorder(engine)


async def test_transient_errors_are_retried_then_succeed(settings, recorder):
    mock = MockProvider().push(_raise(TransientProviderError("503")), _raise(TransientProviderError("429")), reply("ok"))
    router = ModelRouter(settings, {"mock": mock}, recorder=recorder, sleep=_no_sleep)
    with tag(session_id="s1"):
        response = await router.generate("teacher_fast", MSG, purpose="test.retry")
    assert response.text == "ok" and len(mock.requests) == 3
    totals = recorder.session_totals("s1")
    assert totals.calls == 1 and totals.failed_calls == 0


async def test_gives_up_after_max_retries_with_retryable_error(settings, recorder):
    mock = MockProvider().push(*[_raise(TransientProviderError("503 UNAVAILABLE"))] * 3)
    router = ModelRouter(settings, {"mock": mock}, recorder=recorder, sleep=_no_sleep)
    with pytest.raises(ModelCallError) as info, tag(session_id="s2"):
        await router.generate("teacher_fast", MSG)
    assert info.value.retryable and "3 attempts" in str(info.value)
    assert recorder.session_totals("s2").failed_calls == 1


async def test_permanent_errors_are_not_retried(settings):
    mock = MockProvider().push(_raise(ProviderError("400 bad request")), reply("never"))
    router = ModelRouter(settings, {"mock": mock}, sleep=_no_sleep)
    with pytest.raises(ProviderError):
        await router.generate("teacher_fast", MSG)
    assert len(mock.requests) == 1


async def test_timeout_counts_as_transient(settings):
    class Slow(MockProvider):
        async def generate(self, **kwargs):
            await asyncio.sleep(5)

    settings = settings.model_copy(update={"teacher_fast_timeout_s": 0.05, "model_max_retries": 1})
    router = ModelRouter(settings, {"mock": Slow()}, sleep=_no_sleep)
    with pytest.raises(ModelCallError, match="no response within"):
        await router.generate("teacher_fast", MSG)


async def test_stream_is_not_retried_after_text_was_yielded(settings):
    class HalfStream(MockProvider):
        attempts = 0

        async def stream(self, **kwargs):
            HalfStream.attempts += 1
            from backend.llm.schemas import TextDelta

            yield TextDelta(text="Hello ")
            raise TransientProviderError("connection reset")

    router = ModelRouter(settings, {"mock": HalfStream()}, sleep=_no_sleep)
    got = []
    with pytest.raises(ModelCallError):
        async for event in router.stream("teacher_fast", MSG):
            got.append(event)
    assert HalfStream.attempts == 1 and len(got) == 1


async def test_stream_is_retried_when_nothing_was_yielded(settings):
    class FailsFirst(MockProvider):
        attempts = 0

        async def stream(self, **kwargs):
            FailsFirst.attempts += 1
            if FailsFirst.attempts == 1:
                raise TransientProviderError("503")
            from backend.llm.schemas import TextDelta

            yield TextDelta(text="hi")
            yield reply("hi")

    router = ModelRouter(settings, {"mock": FailsFirst()}, sleep=_no_sleep)
    events = [e async for e in router.stream("teacher_fast", MSG)]
    assert FailsFirst.attempts == 2 and events[-1].text == "hi"


def test_gemini_errors_translate_to_transient_or_permanent():
    unavailable = genai_errors.ServerError(503, {"error": {"code": 503, "status": "UNAVAILABLE", "message": "busy"}})
    billing = genai_errors.ClientError(402, {"error": {"code": 402, "status": "RESOURCE_EXHAUSTED", "message": "no credit"}})
    assert isinstance(translate_error(unavailable), TransientProviderError)
    permanent = translate_error(billing)
    assert type(permanent) is ProviderError and "AI Studio" in str(permanent)
    assert isinstance(translate_error(TimeoutError("read timed out")), TransientProviderError)


async def test_gemini_spend_cap_429_fails_fast_while_transient_429_retries(settings, recorder):
    spend_cap = genai_errors.ClientError(
        429,
        {
            "error": {
                "code": 429,
                "status": "RESOURCE_EXHAUSTED",
                "message": "Your project is temporarily rate-limited to prevent exceeding its monthly spending cap.",
            }
        },
    )
    burst_429 = genai_errors.ClientError(
        429,
        {
            "error": {
                "code": 429,
                "status": "RESOURCE_EXHAUSTED",
                "message": "Too many requests per minute, please slow down.",
            }
        },
    )
    assert isinstance(translate_error(burst_429), TransientProviderError)
    translated = translate_error(spend_cap)
    assert type(translated) is ProviderError and "spending cap" in str(translated).lower()

    mock = MockProvider().push(_raise(translated), reply("should not retry"))
    router = ModelRouter(settings, {"mock": mock}, recorder=recorder, sleep=_no_sleep)
    with pytest.raises(ProviderError) as info, tag(session_id="s_cap"):
        await router.generate("teacher_fast", MSG, purpose="test.spend_cap")
    assert len(mock.requests) == 1
    assert "spending cap" in str(info.value).lower()
    totals = recorder.session_totals("s_cap")
    assert totals.failed_calls == 1


def test_prices_follow_their_effective_dates():
    assert price_for("gemini-3.8-flash", date(2026, 12, 31)).input == 0.75
    assert price_for("gemini-3.8-flash", date(2027, 1, 1)).input == 1.50
    assert price_for("unknown-model", date(2026, 12, 9)) is None
    tokens = TokenUsage(input_tokens=1_000_000, output_tokens=100_000, thinking_tokens=100_000, cached_tokens=200_000)
    # Hydrogen: 800k fresh x $1.50 + 200k cached x $0.075 + 200k out x $7.50
    assert cost_usd("gemini-4-hydrogen", tokens, date(2026, 12, 9)) == pytest.approx(1.2 + 0.015 + 1.5)


async def test_project_usage_groups_by_session(settings, recorder):
    mock = MockProvider().push(
        ModelResponse(message=reply("a").message, tokens=TokenUsage(input_tokens=1000, output_tokens=100)),
        ModelResponse(message=reply("b").message, tokens=TokenUsage(input_tokens=1000, output_tokens=100)),
    )
    settings = settings.model_copy(update={"teacher_fast_model": "gemini-4-hydrogen"})
    router = ModelRouter(settings, {"mock": mock}, recorder=recorder)
    for session in ("s_a", "s_b"):
        with tag(session_id=session, project_id="deck"):
            await router.generate("teacher_fast", MSG, purpose="teacher.reply")
    usage = recorder.project_usage("deck")
    assert {s["session_id"] for s in usage["sessions"]} == {"s_a", "s_b"}
    assert usage["calls"] == 2 and usage["cost_usd"] == pytest.approx(2 * (1000 * 1.5 + 100 * 7.5) / 1e6)


async def test_usage_recorder_isolates_by_user_id(settings):
    from backend.db.models import ModelCallRecord
    from backend.telemetry.recorder import CallOutcome
    from sqlmodel import Session as DbSession, select

    eng = make_engine(settings.database_url)
    init_db(eng)
    alice = UsageRecorder(eng, user_id="alice")
    bob = UsageRecorder(eng, user_id="bob")
    with tag(session_id="shared-sess", project_id="shared-proj"):
        alice.record_call(CallOutcome(
            role="teacher_fast", model="gemini-4-hydrogen", latency_ms=50,
            tokens=TokenUsage(input_tokens=100, output_tokens=50),
        ))
    assert alice.project_usage("shared-proj")["calls"] == 1
    assert alice.session_totals("shared-sess").calls == 1
    assert bob.project_usage("shared-proj")["calls"] == 0
    assert bob.session_totals("shared-sess").calls == 0

    from backend.telemetry.speech import MeteredTTS
    from tests.fakes import FakeTTS

    failing_tts = FakeTTS(fail=True)
    metered = MeteredTTS(failing_tts, alice, "gemini-3.8-flash-lite-tts")
    with pytest.raises(Exception), tag(session_id="tts-fail", project_id="shared-proj"):
        async for _ in metered.synthesize("hello world"):
            pass
    with DbSession(eng) as db:
        row = db.exec(select(ModelCallRecord).where(ModelCallRecord.session_id == "tts-fail")).one()
    assert not row.ok and row.cost_usd is None and row.input_tokens == 0 and row.output_tokens == 0
    eng.dispose()


def _api_429(message: str):
    return genai_errors.ClientError(429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": message}})


def _api_503():
    return genai_errors.ServerError(503, {"error": {"code": 503, "status": "UNAVAILABLE", "message": "This model is currently experiencing high demand."}})


def test_free_tier_per_minute_429_is_transient():
    # A per-minute free-tier quota with room left (limit: 10) clears after a backoff, so it must retry.
    per_minute = _api_429(
        "Quota exceeded for metric: generate_content_free_tier_requests, limit: 10, model: gemini-4-hydrogen. "
        "Please retry in 20s."
    )
    assert isinstance(translate_error(per_minute), TransientProviderError)


def test_per_minute_429_that_mentions_billing_is_still_transient():
    """The real free-tier message (seen live): it advises checking billing, but clears within a minute."""
    message = (
        "You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: "
        "generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 3, model: gemini-3.8-flash-lite-tts, "
        "description: Generate content requests per minute limit exceeded on Free Tier. Please retry in 24.2s."
    )
    assert isinstance(translate_error(_api_429(message)), TransientProviderError)


PER_DAY = (
    "You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: "
    "generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen, description: Generate content requests "
    "per day limit exceeded on Free Tier. Please retry in 14h43m45.27s."
)
PER_MINUTE = "Quota exceeded: generate content requests per minute limit exceeded on Free Tier, limit: 3. Please retry in 24.2s."


def test_daily_quota_is_its_own_error_and_says_when_it_returns():
    error = translate_error(_api_429(PER_DAY))
    assert isinstance(error, QuotaExhaustedError) and not isinstance(error, TransientProviderError)
    assert error.retry_after == pytest.approx(14 * 3600 + 43 * 60 + 45.27)
    assert translate_error(_api_429(PER_MINUTE)).retry_after == pytest.approx(24.2)


def _free_router(settings, mock) -> ModelRouter:
    settings.gemini_free_api_key = "free"
    return ModelRouter(settings, {"mock": mock}, sleep=_no_sleep)


async def test_free_tier_uses_the_stand_in_for_the_rest_of_the_day(settings):
    mock = MockProvider().push(_raise(translate_error(_api_429(PER_DAY))), reply("one"), reply("two"))
    router = _free_router(settings, mock)
    assert (await router.generate("teacher_fast", MSG)).text == "one"
    assert (await router.generate("teacher_fast", MSG)).text == "two"
    assert [r.model for r in mock.requests] == ["mock-teacher", settings.cheap_model, settings.cheap_model]


async def test_when_the_stand_in_runs_out_too_the_next_one_takes_over(settings):
    out = translate_error(_api_429(PER_DAY))
    mock = MockProvider().push(_raise(out), _raise(out), reply("still here"), reply("and again"), _raise(out))
    router = _free_router(settings, mock)
    assert (await router.generate("author", MSG)).text == "still here"
    assert (await router.generate("author", MSG)).text == "and again"
    assert [r.model for r in mock.requests[1:]] == [settings.cheap_model, settings.free_stand_ins, settings.free_stand_ins]
    assert mock.requests[-1].thinking_level == settings.thinking_for("author")
    with pytest.raises(QuotaExhaustedError):  # nothing left: say so instead of going round in circles
        await router.generate("author", MSG)


async def test_an_overloaded_model_gives_way_to_the_stand_in(settings):
    busy = translate_error(_api_503())
    mock = MockProvider().push(_raise(busy), reply("one"), _raise(busy), _raise(busy), reply("two"), reply("three"))
    router = _free_router(settings, mock)
    assert (await router.generate("deep_grader", MSG)).text == "one"  # a single hiccup is only tried again
    assert (await router.generate("deep_grader", MSG)).text == "two"
    assert (await router.generate("deep_grader", MSG)).text == "three"  # and isn't asked again for a while
    assert [r.model for r in mock.requests] == ["mock-grader"] * 4 + [settings.cheap_model] * 2


async def test_a_paid_model_is_never_swapped(settings):
    busy = translate_error(_api_503())
    mock = MockProvider().push(*[_raise(busy)] * 12)
    with pytest.raises(ModelCallError):
        await ModelRouter(settings, {"mock": mock}, sleep=_no_sleep).generate("deep_grader", MSG)
    assert {r.model for r in mock.requests} == {"mock-grader"}


async def test_a_last_resort_talks_without_thinking_first(settings):
    out = translate_error(_api_429(PER_DAY))
    mock = MockProvider().push(_raise(out), _raise(out), reply("Hello."))
    await _free_router(settings, mock).generate("teacher_fast", MSG)
    assert mock.requests[-1].thinking_level == "minimal"


async def test_paid_keys_never_switch_models_silently(settings):
    mock = MockProvider().push(_raise(translate_error(_api_429(PER_DAY))), reply("never"))
    with pytest.raises(QuotaExhaustedError):
        await ModelRouter(settings, {"mock": mock}, sleep=_no_sleep).generate("teacher_fast", MSG)


async def test_a_conversation_does_not_wait_out_a_per_minute_limit(settings):
    mock = MockProvider().push(_raise(translate_error(_api_429(PER_MINUTE))), reply("Right away."))
    events = [e async for e in _free_router(settings, mock).stream("teacher_fast", MSG)]
    assert events[-1].text == "Right away." and mock.requests[-1].model == settings.cheap_model


def test_free_tier_zero_limit_and_billing_429_are_permanent():
    zero_limit = translate_error(_api_429("Quota exceeded for metric: generate_content_free_tier_requests, limit: 0"))
    assert type(zero_limit) is ProviderError and "limit: 0" in str(zero_limit)
    billing = translate_error(_api_429("Your billing account is not linked; enable billing to continue."))
    assert type(billing) is ProviderError and "AI Studio" in str(billing)


async def test_free_tier_per_minute_429_is_retried_then_succeeds(settings, recorder):
    per_minute = translate_error(_api_429("Quota exceeded for metric: free_tier_requests, limit: 10. Retry in 20s."))
    mock = MockProvider().push(_raise(per_minute), reply("second try works"))
    router = ModelRouter(settings, {"mock": mock}, recorder=recorder, sleep=_no_sleep)
    response = await router.generate("teacher_fast", MSG, purpose="test.free_per_minute")
    assert response.text == "second try works" and len(mock.requests) == 2
