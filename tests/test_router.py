import pytest

from backend.config import Settings
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter, RoutingError
from backend.llm.schemas import CanonicalMessage, ForcedTool, TextPart, ToolDefinition

pytestmark = pytest.mark.anyio

MSG = [CanonicalMessage(role="user", parts=[TextPart(text="hi")])]


async def test_role_resolves_model_from_settings(settings):
    mock = MockProvider().push(reply("a"), reply("b"))
    router = ModelRouter(settings, {"mock": mock})
    await router.generate("teacher_fast", MSG)
    await router.generate("deep_grader", MSG)
    assert [r.model for r in mock.requests] == ["mock-teacher", "mock-grader"]


async def test_per_role_provider_override(settings):
    settings = settings.model_copy(update={"qa_vision_provider": "other"})
    main, other = MockProvider().push(reply("x")), MockProvider().push(reply("y"))
    router = ModelRouter(settings, {"mock": main, "other": other})
    assert (await router.generate("qa_vision", MSG)).text == "y"
    assert not main.requests


async def test_unconfigured_role_fails_loudly():
    router = ModelRouter(Settings(_env_file=None, llm_provider="mock"), {"mock": MockProvider()})
    with pytest.raises(RoutingError, match="TEACHER_FAST_MODEL"):
        await router.generate("teacher_fast", MSG)


async def test_unknown_provider_and_role(settings):
    router = ModelRouter(settings, {})
    with pytest.raises(RoutingError):
        await router.generate("teacher_fast", MSG)
    with pytest.raises(RoutingError):
        router.resolve("nope")  # type: ignore[arg-type]


async def test_tool_choice_and_tools_reach_provider(settings):
    mock = MockProvider().push(reply("ok"))
    tool = ToolDefinition(name="t", description="d")
    await ModelRouter(settings, {"mock": mock}).generate(
        "teacher_fast", MSG, system="sys", tools=[tool], tool_choice=ForcedTool(name="t")
    )
    req = mock.requests[0]
    assert req.system == "sys" and req.tool_names == ["t"] and req.tool_choice == ForcedTool(name="t")


async def test_mock_records_deep_copies_and_errors_when_exhausted(settings):
    mock = MockProvider().push(reply("one"))
    router = ModelRouter(settings, {"mock": mock})
    msgs = [CanonicalMessage(role="user", parts=[TextPart(text="before")])]
    await router.generate("teacher_fast", msgs)
    msgs[0].parts[0].text = "after"
    assert mock.requests[0].messages[0].text == "before"
    with pytest.raises(Exception, match="exhausted"):
        await router.generate("teacher_fast", msgs)


async def test_stream_passes_through_provider_events(settings):
    from backend.llm.schemas import ModelResponse, TextDelta

    mock = MockProvider().push(reply("one two three"))
    events = [e async for e in ModelRouter(settings, {"mock": mock}).stream("teacher_fast", MSG)]
    assert "".join(e.text for e in events if isinstance(e, TextDelta)) == "one two three"
    assert isinstance(events[-1], ModelResponse) and mock.requests[0].streamed


async def test_thinking_level_reaches_provider_for_generate_and_stream(settings):
    settings = settings.model_copy(update={"thinking_level": "medium", "deep_grader_thinking_level": "high"})
    mock = MockProvider().push(reply("a"), reply("b"))
    router = ModelRouter(settings, {"mock": mock})
    await router.generate("deep_grader", MSG)
    async for _ in router.stream("teacher_fast", MSG):
        pass
    assert [(r.thinking_level, r.streamed) for r in mock.requests] == [("high", False), ("medium", True)]
