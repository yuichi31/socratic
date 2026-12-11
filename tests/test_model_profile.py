"""Model profiles: free-tier key, cheap models, expensive (the .env values), and the launch flags.

Offline. Profiles are checked on Settings objects, the health endpoint, the recorder's cost,
the launch helpers and the deck limits. Mock-provider roles are never changed by a profile.
"""

from __future__ import annotations

import asyncio
import inspect

import pytest
from fastapi.testclient import TestClient

import scripts.deck_eval as deck_eval
import scripts.live_check as live_check
from backend.api import __main__ as server_main
from backend.api.app import create_app
from backend.authoring import pipeline
from backend.authoring.pipeline import AUTHOR_PARALLEL, build_deck
from backend.config import NO_FREE_TIER, Settings
from backend.llm.providers import MockProvider
from backend.llm.router import ModelRouter
from backend.llm.schemas import TokenUsage
from backend.model_profile import describe_models
from backend.services import Services
from backend.telemetry import UsageRecorder, tag
from backend.telemetry.recorder import CallOutcome
from tests.fakes import FakeSTT, FakeTTS
from tests.test_authoring import FakeRenderer, model

PAID_KEY = "paid-key"
FREE_KEY = "free-key"
GEMINI_ROLES = {
    "teacher_fast_model": "gemini-4-hydrogen",
    "assessor_fast_model": "gemini-3.5-flash-lite",
    "qa_vision_model": "gemini-4-hydrogen",
    "deep_grader_model": "gemini-4-neon",
    "scribe_fast_model": "gemini-3.5-flash-lite",
}


def gemini(**overrides) -> Settings:
    base = {"_env_file": None, "gemini_api_key": PAID_KEY, "stt_model": "stt-model", "tts_model": "tts-model", **GEMINI_ROLES}
    base.update(overrides)
    return Settings(**base)


# ---------------------------------------------------------------- cheap (no free key)


def test_cheap_profile_replaces_every_gemini_text_role_and_keeps_speech():
    s = gemini()
    assert s.profile == "cheap" and not s.free_tier
    for role in ("teacher_fast", "assessor_fast", "qa_vision", "deep_grader", "scribe_fast"):
        assert s.model_for(role) == "gemini-3.5-flash-lite", role
    assert s.thinking_for("teacher_fast") == "low"
    assert s.thinking_for("qa_vision") == "low" and s.thinking_for("deep_grader") == "low"
    assert s.thinking_for("assessor_fast") == "minimal"  # blocks speech, so it stays minimal
    assert (s.stt_model, s.tts_model) == ("stt-model", "tts-model")
    assert s.gemini_api_key == PAID_KEY  # no free key: the configured key is used


def test_expensive_profile_keeps_the_configured_models_and_the_paid_key_even_with_a_free_key():
    s = gemini(model_profile="expensive", gemini_free_api_key=FREE_KEY)
    assert s.profile == "expensive" and not s.free_tier
    assert s.model_for("teacher_fast") == "gemini-4-hydrogen"
    assert s.model_for("deep_grader") == "gemini-4-neon"
    assert s.thinking_for("teacher_fast") == "medium"
    assert s.gemini_api_key == PAID_KEY
    assert s.expensive_models["deep_grader"] == "gemini-4-neon"


def test_expensive_models_records_the_configured_models_for_display():
    s = gemini()
    assert s.expensive_models["teacher_fast"] == "gemini-4-hydrogen"
    assert s.expensive_models["deep_grader"] == "gemini-4-neon"


def test_fallback_roles_resolve_on_the_cheap_model():
    s = Settings(_env_file=None, gemini_api_key=PAID_KEY, teacher_fast_model="gemini-4-hydrogen")
    assert s.model_for("author") == "gemini-3.5-flash-lite"
    assert s.model_for("assessor_fast") == "gemini-3.5-flash-lite"
    assert s.thinking_for("author") == "low"
    assert s.thinking_for("assessor_fast") == "minimal"
    expensive = Settings(_env_file=None, model_profile="expensive", teacher_fast_model="gemini-4-hydrogen")
    assert expensive.model_for("author") == "gemini-4-hydrogen"  # the fallback still works when not cheap


def test_mock_provider_roles_are_untouched_by_a_profile():
    s = Settings(_env_file=None, llm_provider="mock", teacher_fast_model="mock-teacher", deck_parallel=5)
    assert s.model_for("teacher_fast") == "mock-teacher"
    assert s.thinking_for("teacher_fast") == "medium"
    assert s.profile == "cheap"


def test_model_profile_defaults_to_cheap_and_reads_the_environment(monkeypatch):
    assert Settings(_env_file=None).model_profile == "cheap"
    monkeypatch.setenv("MODEL_PROFILE", "expensive")
    assert Settings(_env_file=None).profile == "expensive"


# ---------------------------------------------------------------- free tier


@pytest.mark.parametrize("env_name", ["GEMINI_API_KEY_FREE", "GEMINI_FREE_API_KEY"])
def test_either_free_key_name_is_accepted_from_the_environment(monkeypatch, env_name):
    monkeypatch.setenv(env_name, FREE_KEY)
    s = Settings(_env_file=None, gemini_api_key=PAID_KEY)
    assert s.gemini_free_api_key == FREE_KEY
    assert s.profile == "free" and s.free_tier and s.gemini_api_key == FREE_KEY


def test_free_key_can_be_passed_by_field_name():
    s = Settings(_env_file=None, gemini_free_api_key=FREE_KEY)
    assert s.gemini_free_api_key == FREE_KEY and s.free_tier


def test_free_mode_keeps_models_that_have_a_free_tier_and_their_thinking_levels():
    s = gemini(gemini_free_api_key=FREE_KEY, teacher_fast_thinking_level="low", assessor_fast_thinking_level="minimal",
               deep_grader_thinking_level="high")
    assert s.profile == "free" and s.free_tier
    assert s.gemini_api_key == FREE_KEY  # every call, speech included, uses the free key
    assert s.model_for("teacher_fast") == "gemini-4-hydrogen"
    assert s.model_for("qa_vision") == "gemini-4-hydrogen"
    assert s.model_for("assessor_fast") == "gemini-3.5-flash-lite"
    assert s.thinking_for("teacher_fast") == "low" and s.thinking_for("assessor_fast") == "minimal"
    assert (s.stt_model, s.tts_model) == ("stt-model", "tts-model")


def test_free_mode_swaps_a_model_without_a_free_tier_for_the_fallback_and_keeps_its_thinking():
    s = gemini(gemini_free_api_key=FREE_KEY, deep_grader_thinking_level="high")
    assert s.model_for("deep_grader") == "gemini-4-hydrogen"
    assert s.thinking_for("deep_grader") == "high"
    assert s.expensive_models["deep_grader"] == "gemini-4-neon"  # display still shows what .env configured


@pytest.mark.parametrize("model_name", sorted(NO_FREE_TIER))
def test_every_model_without_a_free_tier_is_swapped(model_name):
    s = gemini(gemini_free_api_key=FREE_KEY, teacher_fast_model=model_name)
    assert s.model_for("teacher_fast") == "gemini-4-hydrogen"


def test_free_fallback_model_is_configurable(monkeypatch):
    monkeypatch.setenv("FREE_FALLBACK_MODEL", "gemini-3.5-flash-lite")
    s = gemini(gemini_free_api_key=FREE_KEY)
    assert s.model_for("deep_grader") == "gemini-3.5-flash-lite"


def test_free_mode_limits_parallel_slides_and_raises_retries_unless_set_explicitly():
    s = gemini(gemini_free_api_key=FREE_KEY)
    assert (s.deck_parallel, s.model_max_retries) == (2, 5)
    kept = gemini(gemini_free_api_key=FREE_KEY, deck_parallel=4, model_max_retries=1)
    assert (kept.deck_parallel, kept.model_max_retries) == (4, 1)


def test_deck_parallel_from_the_environment_counts_as_explicit(monkeypatch):
    monkeypatch.setenv("DECK_PARALLEL", "4")
    s = Settings(_env_file=None, gemini_free_api_key=FREE_KEY)
    assert s.deck_parallel == 4 and s.model_max_retries == 5


def test_free_key_is_ignored_in_cheap_mode_only_when_expensive():
    s = gemini(gemini_free_api_key=FREE_KEY, model_profile="expensive")
    assert not s.free_tier and s.deck_parallel == 5 and s.model_max_retries == 2


# ---------------------------------------------------------------- launch flags and the startup line


def test_launch_defaults_to_cheap_and_sets_the_variable(monkeypatch):
    monkeypatch.setenv("MODEL_PROFILE", "expensive")
    assert server_main.resolve_profile([]) == "cheap"
    assert Settings(_env_file=None).model_profile == "cheap"


def test_expensive_flag_sets_the_variable(monkeypatch):
    monkeypatch.delenv("MODEL_PROFILE", raising=False)
    assert server_main.resolve_profile(["--expensive"]) == "expensive"
    assert Settings(_env_file=None).model_profile == "expensive"
    monkeypatch.setenv("MODEL_PROFILE", "cheap")  # so the flag's write is undone after the test
    server_main.resolve_profile(["--cheap"])


def test_expensive_and_cheap_together_are_refused():
    with pytest.raises(SystemExit):
        server_main.resolve_profile(["--expensive", "--cheap"])


def test_startup_line_names_each_mode():
    assert describe_models(gemini()).startswith("Models: cheap (gemini-3.5-flash-lite for every role")
    free = describe_models(gemini(gemini_free_api_key=FREE_KEY))
    assert free.startswith("Models: free tier") and "deck_parallel=2" in free and "model_max_retries=5" in free
    assert describe_models(gemini(model_profile="expensive")).startswith("Models: expensive (teacher_fast=gemini-4-hydrogen")


# ---------------------------------------------------------------- health, cost, deck limits


def _client(settings: Settings) -> TestClient:
    mock = MockProvider()
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    return TestClient(create_app(svc))


def test_health_reports_the_profile_and_free_tier(settings):
    with _client(settings.model_copy(update={"model_profile": "cheap"})) as c:
        body = c.get("/api/health").json()
    assert body["model_profile"] == "cheap" and body["free_tier"] is False
    free = Settings(_env_file=None, llm_provider="mock", gemini_free_api_key=FREE_KEY, teacher_fast_model="mock-teacher",
                    database_url=settings.database_url, storage_dir=settings.storage_dir)
    with _client(free) as c:
        body = c.get("/api/health").json()
    assert body["model_profile"] == "free" and body["free_tier"] is True


def test_free_tier_calls_are_recorded_at_zero_cost_with_their_tokens(engine):
    outcome = CallOutcome(role="teacher_fast", model="gemini-3.5-flash-lite", latency_ms=1.0,
                          tokens=TokenUsage(input_tokens=1_000_000, output_tokens=1_000_000))
    paid = UsageRecorder(engine)
    free = UsageRecorder(engine, free_tier=True)
    with tag(session_id="paid-s"):
        paid.record_call(outcome)
    with tag(session_id="free-s"):
        row = free.record_call(outcome)
    assert paid.session_totals("paid-s").cost_usd > 0
    totals = free.session_totals("free-s")
    assert row.cost_usd == 0.0 and totals.cost_usd == 0.0 and totals.unpriced_calls == 0
    assert totals.input_tokens == 1_000_000  # the usage is still counted, only the price is zero


@pytest.mark.anyio
async def test_build_deck_limits_slides_in_flight_to_the_parallel_setting(settings, monkeypatch):
    in_flight, peak = 0, 0

    async def spy(router, renderer, plan, index, **kwargs):
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        await asyncio.sleep(0.01)
        in_flight -= 1
        return None

    monkeypatch.setattr(pipeline, "_build_slide", spy)
    mock = MockProvider()
    mock.push(*([model] * 64))
    await build_deck(ModelRouter(settings, {"mock": mock}), FakeRenderer(), prompt="caching", length="short", parallel=2)
    assert peak == 2
    in_flight, peak = 0, 0
    mock.push(*([model] * 64))
    await build_deck(ModelRouter(settings, {"mock": mock}), FakeRenderer(), prompt="caching", length="short")
    assert peak == AUTHOR_PARALLEL  # the default is unchanged


def test_build_deck_default_parallel_is_the_author_constant():
    assert inspect.signature(build_deck).parameters["parallel"].default == AUTHOR_PARALLEL


# ---------------------------------------------------------------- scripts


def test_dry_run_prints_the_profile_and_reads_no_settings(capsys, monkeypatch):
    monkeypatch.setattr(deck_eval, "get_settings", lambda: pytest.fail("dry run must not read settings"))
    monkeypatch.delenv("MODEL_PROFILE", raising=False)
    assert deck_eval.main(["--dry-run", "--expensive"]) == 0
    assert "Model profile: expensive" in capsys.readouterr().out
    assert deck_eval.main(["--dry-run"]) == 0
    assert "Model profile: cheap" in capsys.readouterr().out
    monkeypatch.setenv("MODEL_PROFILE", "cheap")  # undo the flag's write once the test ends


def test_live_check_override_still_wins_in_the_cheap_profile(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)  # no .env here
    monkeypatch.setenv("TEACHER_FAST_MODEL", "gemini-4-hydrogen")
    monkeypatch.setenv("QA_VISION_MODEL", "gemini-4-hydrogen")
    monkeypatch.setenv("MODEL_PROFILE", "cheap")
    s = live_check.build_settings({"qa_vision": "gemini-4-neon"})
    assert s.model_for("qa_vision") == "gemini-4-neon"
    assert s.model_for("teacher_fast") == "gemini-3.5-flash-lite"
    with pytest.raises(SystemExit):
        live_check.build_settings({"nonsense": "x"})
