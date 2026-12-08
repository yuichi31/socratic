"""GeminiProvider translation, tested without the network."""

import base64

import pytest
from google.genai import types

from backend.llm.providers.gemini import (
    GeminiProvider,
    build_config,
    from_gemini_response,
    to_gemini_contents,
)
from backend.llm.schemas import (
    CanonicalMessage,
    ForcedTool,
    ImagePart,
    TextPart,
    ToolDefinition,
    ToolResultPart,
)

SIG_CALL = b"\x00\x01signature-for-call\xff"
SIG_TEXT = b"text-part-signature\x10"
TOOLS = [
    ToolDefinition(
        name="record_turn_assessment",
        description="classify",
        parameters={"type": "object", "properties": {"assessment": {"type": "string"}}},
    ),
    ToolDefinition(name="draw_diagram", description="draw"),
]


def _response(parts, finish="STOP"):
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=parts), finish_reason=finish)]
    )


def test_thought_signature_round_trips_byte_for_byte():
    raw = _response(
        [
            types.Part(text="Let me check.", thought_signature=SIG_TEXT),
            types.Part(
                function_call=types.FunctionCall(name="fact_check_slide", args={"slide_index": 3}, id="fc_9"),
                thought_signature=SIG_CALL,
            ),
        ]
    )
    canonical = from_gemini_response(raw)
    text_part, call = canonical.message.parts
    assert call.name == "fact_check_slide" and call.arguments == {"slide_index": 3} and call.id == "fc_9"
    assert base64.b64decode(call.provider_metadata["gemini"]["thought_signature"]) == SIG_CALL
    assert base64.b64decode(text_part.provider_metadata["gemini"]["thought_signature"]) == SIG_TEXT

    # survives JSON serialisation, as it will when history is persisted later
    restored_msg = CanonicalMessage.model_validate_json(canonical.message.model_dump_json())
    history = [
        CanonicalMessage(role="user", parts=[TextPart(text="is slide 3 still right?")]),
        restored_msg,
        CanonicalMessage(
            role="tool",
            parts=[ToolResultPart(call_id=call.id, name=call.name, result={"status": "dispatched"})],
        ),
    ]
    contents = to_gemini_contents(history)
    assert [c.role for c in contents] == ["user", "model", "user"]
    model_parts = contents[1].parts
    assert model_parts[0].thought_signature == SIG_TEXT
    assert model_parts[1].thought_signature == SIG_CALL
    assert model_parts[1].function_call.id == "fc_9"
    fr = contents[2].parts[0].function_response
    assert fr.name == "fact_check_slide" and fr.id == "fc_9" and fr.response == {"status": "dispatched"}


def test_missing_native_id_is_never_invented():
    raw = _response([types.Part(function_call=types.FunctionCall(name="draw_diagram", args={}))])
    call = from_gemini_response(raw).message.parts[0]
    assert call.id.startswith("call_")  # canonical id for pairing
    contents = to_gemini_contents(
        [
            CanonicalMessage(role="user", parts=[TextPart(text="draw")]),
            CanonicalMessage(role="assistant", parts=[call]),
            CanonicalMessage(role="tool", parts=[ToolResultPart(call_id=call.id, name=call.name)]),
        ]
    )
    assert contents[1].parts[0].function_call.id is None
    assert contents[2].parts[0].function_response.id is None


def test_signature_only_and_thought_parts():
    raw = _response(
        [
            types.Part(text="thinking...", thought=True),
            types.Part(text="Answer."),
            types.Part(thought_signature=SIG_TEXT),
        ]
    )
    msg = from_gemini_response(raw).message
    assert msg.text == "Answer."
    assert len(msg.parts) == 2 and msg.parts[1].text == ""
    assert to_gemini_contents([msg])[0].parts[1].thought_signature == SIG_TEXT


def test_images_and_stripped_placeholders():
    msg = CanonicalMessage(
        role="user",
        parts=[
            TextPart(text="critique this"),
            ImagePart(data=b"\x89PNG", label="whiteboard"),
            ImagePart(data=None, placeholder="[slide 2 image (removed)]"),
        ],
    )
    parts = to_gemini_contents([msg])[0].parts
    assert parts[1].text == "[whiteboard]"
    assert parts[2].inline_data.data == b"\x89PNG" and parts[2].inline_data.mime_type == "image/png"
    assert parts[3].text == "[slide 2 image (removed)]"


def test_consecutive_same_role_messages_merge():
    contents = to_gemini_contents(
        [
            CanonicalMessage(role="tool", parts=[ToolResultPart(call_id="x", name="t")]),
            CanonicalMessage(role="user", parts=[TextPart(text="next question")]),
        ]
    )
    assert len(contents) == 1 and len(contents[0].parts) == 2


@pytest.mark.parametrize(
    "choice, mode, allowed",
    [
        (ForcedTool(name="record_turn_assessment"), "ANY", ["record_turn_assessment"]),
        ("auto", "AUTO", None),
        ("none", "NONE", None),
    ],
)
def test_tool_choice_mapping(choice, mode, allowed):
    cfg = build_config(system="directive", tools=TOOLS, tool_choice=choice, response_schema=None)
    fcc = cfg.tool_config.function_calling_config
    assert fcc.mode.value == mode
    assert fcc.allowed_function_names == allowed
    assert cfg.system_instruction == "directive"
    assert [d.name for d in cfg.tools[0].function_declarations] == ["record_turn_assessment", "draw_diagram"]
    assert cfg.automatic_function_calling.disable is True


def test_forced_tool_without_tools_is_an_error():
    with pytest.raises(ValueError):
        build_config(system=None, tools=None, tool_choice=ForcedTool(name="x"), response_schema=None)


def test_response_schema_sets_json_mode():
    schema = {"type": "object", "properties": {"pass": {"type": "boolean"}}}
    cfg = build_config(system=None, tools=None, tool_choice="auto", response_schema=schema)
    assert cfg.response_mime_type == "application/json" and cfg.response_json_schema == schema


class FakeAioModels:
    def __init__(self, response=None, chunks=None):
        self.response, self.chunks, self.calls = response, chunks or [], []

    async def generate_content(self, *, model, contents, config):
        self.calls.append((model, contents, config))
        return self.response

    async def generate_content_stream(self, *, model, contents, config):
        self.calls.append((model, contents, config))

        async def gen():
            for chunk in self.chunks:
                yield chunk

        return gen()


class FakeClient:
    def __init__(self, models):
        self.aio = type("Aio", (), {"models": models})()


@pytest.mark.anyio
async def test_generate_uses_async_client_and_config():
    models = FakeAioModels(response=_response([types.Part(text="hello")]))
    out = await GeminiProvider(client=FakeClient(models)).generate(
        model="gemini-x",
        messages=[CanonicalMessage(role="user", parts=[TextPart(text="hi")])],
        tools=TOOLS,
        tool_choice=ForcedTool(name="record_turn_assessment"),
    )
    model, contents, config = models.calls[0]
    assert out.text == "hello" and out.finish_reason == "STOP"
    assert model == "gemini-x" and contents[0].parts[0].text == "hi"
    assert config.tool_config.function_calling_config.mode.value == "ANY"


@pytest.mark.anyio
async def test_stream_yields_deltas_then_full_message_with_signatures():
    from backend.llm.schemas import ModelResponse, TextDelta

    chunks = [
        _response([types.Part(text="Decode is ")], finish=None),
        _response([types.Part(text="memory bound.")], finish=None),
        _response(
            [
                types.Part(
                    function_call=types.FunctionCall(name="draw_diagram", args={"intent": "x"}),
                    thought_signature=SIG_CALL,
                )
            ]
        ),
        _response([types.Part(thought_signature=SIG_TEXT)]),
    ]
    events = [
        e
        async for e in GeminiProvider(client=FakeClient(FakeAioModels(chunks=chunks))).stream(
            model="m", messages=[CanonicalMessage(role="user", parts=[TextPart(text="q")])], tools=TOOLS
        )
    ]
    assert [e.text for e in events if isinstance(e, TextDelta)] == ["Decode is ", "memory bound."]
    final = events[-1]
    assert isinstance(final, ModelResponse) and final.finish_reason == "STOP"
    assert final.text == "Decode is memory bound."
    assert final.tool_calls[0].name == "draw_diagram"
    sigs = [base64.b64decode(p.provider_metadata["gemini"]["thought_signature"]) for p in final.message.parts if p.provider_metadata and "thought_signature" in p.provider_metadata["gemini"]]
    assert sigs == [SIG_CALL, SIG_TEXT]  # kept on the parts they arrived with


def test_client_factory_sets_api_version():
    from backend.llm.providers.gemini import make_gemini_client

    client = make_gemini_client("fake-key", api_version="v1beta")
    assert client._api_client._http_options.api_version == "v1beta"


def test_requires_api_key_without_client():
    with pytest.raises(Exception, match="GEMINI_API_KEY"):
        GeminiProvider(api_key=None)


def test_build_config_maps_thinking_level():
    cfg = build_config(system=None, tools=None, tool_choice="auto", response_schema=None, thinking_level="medium")
    assert cfg.thinking_config.thinking_level == types.ThinkingLevel.MEDIUM
    plain = build_config(system=None, tools=None, tool_choice="auto", response_schema=None)
    assert plain.thinking_config is None
