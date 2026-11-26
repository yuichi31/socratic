from backend.config import Settings


def test_role_models_and_provider_override():
    s = Settings(_env_file=None, teacher_fast_model="m-teach", qa_vision_provider="other")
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
