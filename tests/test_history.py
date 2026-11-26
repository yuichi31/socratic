from backend.llm.history import group_turns, trim_and_sanitize_turns
from backend.llm.schemas import CanonicalMessage, ImagePart, TextPart, ToolCallPart, ToolResultPart

SIG = {"gemini": {"thought_signature": "c2ln"}}


def _turn(i: int, with_tool: bool = False, with_image: bool = True) -> list[CanonicalMessage]:
    tid = f"t{i}"
    user_parts = [TextPart(text=f"q{i}")]
    if with_image:
        user_parts.append(ImagePart(data=b"png%d" % i, label=f"slide {i}", provider_metadata={"k": i}))
    msgs = [CanonicalMessage(role="user", parts=user_parts, turn_id=tid)]
    if with_tool:
        msgs.append(
            CanonicalMessage(
                role="assistant",
                turn_id=tid,
                parts=[ToolCallPart(id=f"c{i}", name="draw_diagram", provider_metadata=SIG)],
            )
        )
        msgs.append(
            CanonicalMessage(role="tool", turn_id=tid, parts=[ToolResultPart(call_id=f"c{i}", name="draw_diagram")])
        )
    msgs.append(CanonicalMessage(role="assistant", turn_id=tid, parts=[TextPart(text=f"a{i}")]))
    return msgs


def _history(n: int) -> list[CanonicalMessage]:
    out = []
    for i in range(n):
        out += _turn(i, with_tool=(i % 3 == 0))
    return out


def test_group_turns_keeps_tool_messages_with_their_turn():
    turns = group_turns(_turn(0, with_tool=True) + _turn(1))
    assert [len(t) for t in turns] == [4, 2]
    assert [m.role for m in turns[0]] == ["user", "assistant", "tool", "assistant"]


def test_keeps_last_8_whole_turns():
    out = trim_and_sanitize_turns(_history(12))
    turns = group_turns(out)
    assert len(turns) == 8
    assert {m.turn_id for m in out} == {f"t{i}" for i in range(4, 12)}


def test_no_orphaned_tool_calls_or_results_at_boundary():
    # turn 3 (a tool turn) sits exactly on the boundary for max_turns=9 vs 8
    for max_turns in range(1, 13):
        out = trim_and_sanitize_turns(_history(12), max_turns=max_turns)
        calls = {p.id for m in out for p in m.parts if isinstance(p, ToolCallPart)}
        results = {p.call_id for m in out for p in m.parts if isinstance(p, ToolResultPart)}
        assert calls == results, max_turns
        assert out[0].role == "user"


def test_strips_images_from_older_turns_only_and_keeps_metadata():
    out = trim_and_sanitize_turns(_history(3))
    images = [(m.turn_id, p) for m in out for p in m.parts if isinstance(p, ImagePart)]
    older = [p for tid, p in images if tid != "t2"]
    current = [p for tid, p in images if tid == "t2"]
    assert all(p.data is None and p.placeholder for p in older)
    assert older[0].placeholder == "[slide 0 (removed)]"
    assert [p.provider_metadata for p in older] == [{"k": 0}, {"k": 1}]
    assert current[0].data == b"png2"
    sig_parts = [p for m in out for p in m.parts if p.provider_metadata == SIG]
    assert sig_parts, "signature-bearing tool call must survive trimming"


def test_does_not_mutate_input():
    history = _history(10)
    before = [m.model_dump() for m in history]
    trim_and_sanitize_turns(history)
    assert [m.model_dump() for m in history] == before
