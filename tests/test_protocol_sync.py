"""backend/voice/protocol.py is the source of truth for the WebSocket contract;
frontend/src/protocol.ts mirrors it by hand. Fail if the message types drift."""

import re
from pathlib import Path

from backend.state.models import TutorMode
from backend.voice import protocol as p

TS = (Path(__file__).resolve().parents[1] / "frontend" / "src" / "protocol.ts").read_text(encoding="utf-8")


def _ts_types(union: str) -> set[str]:
    block = TS.split(f"export type {union} =", 1)[1].split(";\n\n", 1)[0] + ";"
    return set(re.findall(r'type: "(\w+)"', block))


def test_client_message_types_match():
    assert _ts_types("ClientMessage") == set(p.CLIENT_TYPES)
    assert set(p.CLIENT_TYPES) == {m.model_fields["type"].default for m in p.ClientMessage.__args__[0].__args__}


def test_server_message_types_match():
    assert _ts_types("ServerMessage") == set(p.SERVER_TYPES)
    assert set(p.SERVER_TYPES) == {m.model_fields["type"].default for m in p.ServerMessage.__args__}


def test_tutor_modes_match():
    block = TS.split("export type TutorMode =", 1)[1].split(";", 1)[0]
    assert set(re.findall(r'"(\w+)"', block)) == {m.value for m in TutorMode}
