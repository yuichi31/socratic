import pytest

from backend.config import Settings
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter, RoutingError
from backend.llm.schemas import CanonicalMessage, ForcedTool, TextPart, ToolDefinition

MSG = [CanonicalMessage(role="user", parts=[TextPart(text="hi")])]


def test_role_resolves_model_from_settings(settings):
    mock = MockProvider().push(reply("a"), reply("b"))
    router = ModelRouter(settings, {"mock": mock})
    router.generate("teacher_fast", MSG)
    router.generate("deep_grader", MSG)
    assert [r.model for r in mock.requests] == ["mock-teacher", "mock-grader"]


def test_per_role_provider_override(settings):
    settings = settings.model_copy(update={"qa_vision_provider": "other"})
    main, other = MockProvider().push(reply("x")), MockProvider().push(reply("y"))
    router = ModelRouter(settings, {"mock": main, "other": other})
    assert router.generate("qa_vision", MSG).text == "y"
    assert not main.requests


def test_unconfigured_role_fails_loudly():
    router = ModelRouter(Settings(_env_file=None, llm_provider="mock"), {"mock": MockProvider()})
    with pytest.raises(RoutingError, match="TEACHER_FAST_MODEL"):
        router.generate("teacher_fast", MSG)


def test_unknown_provider_and_role(settings):
    router = ModelRouter(settings, {})
    with pytest.raises(RoutingError):
        router.generate("teacher_fast", MSG)
    with pytest.raises(RoutingError):
        router.resolve("nope")  # type: ignore[arg-type]


def test_tool_choice_and_tools_reach_provider(settings):
    mock = MockProvider().push(reply("ok"))
    tool = ToolDefinition(name="t", description="d")
    ModelRouter(settings, {"mock": mock}).generate(
        "teacher_fast", MSG, system="sys", tools=[tool], tool_choice=ForcedTool(name="t")
    )
    req = mock.requests[0]
    assert req.system == "sys" and req.tool_names == ["t"] and req.tool_choice == ForcedTool(name="t")


def test_mock_records_deep_copies_and_errors_when_exhausted(settings):
    mock = MockProvider().push(reply("one"))
    router = ModelRouter(settings, {"mock": mock})
    msgs = [CanonicalMessage(role="user", parts=[TextPart(text="before")])]
    router.generate("teacher_fast", msgs)
    msgs[0].parts[0].text = "after"
    assert mock.requests[0].messages[0].text == "before"
    with pytest.raises(Exception, match="exhausted"):
        router.generate("teacher_fast", msgs)
