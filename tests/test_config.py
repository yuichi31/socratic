from backend.config import Settings


def test_role_models_and_provider_override():
    # These tests check the configured mapping itself, so they opt into the expensive profile explicitly.
    s = Settings(_env_file=None, model_profile="expensive", teacher_fast_model="m-teach", qa_vision_provider="other")
    assert s.model_for("teacher_fast") == "m-teach"
    assert s.model_for("deep_grader") is None
    assert s.provider_for("teacher_fast") == "gemini"
    assert s.provider_for("qa_vision") == "other"


def test_settings_read_environment(monkeypatch):
    monkeypatch.setenv("TEACHER_FAST_MODEL", "from-env")
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    s = Settings(_env_file=None)
    assert s.teacher_fast_model == "from-env"
    assert s.llm_provider == "mock"


def test_thinking_level_default_and_per_role_override():
    s = Settings(_env_file=None, deep_grader_thinking_level="high")
    assert s.thinking_for("teacher_fast") == "medium"
    assert s.thinking_for("deep_grader") == "high"
    assert Settings(_env_file=None, thinking_level=None).thinking_for("scribe_fast") is None


def test_thinking_level_rejects_unknown_values():
    import pydantic
    import pytest

    with pytest.raises(pydantic.ValidationError):
        Settings(_env_file=None, thinking_level="extreme")
