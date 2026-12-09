"""HTTP + WebSocket API through FastAPI's TestClient."""

import base64
import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from reportlab.pdfgen import canvas

from backend.api.app import create_app
from backend.ingestion import pptx as pptx_mod
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from tests.fakes import FakeSTT, FakeTTS


def _pdf(pages):
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for t in pages:
        c.drawString(72, 700, t)
        c.showPage()
    c.save()
    return buf.getvalue()


@pytest.fixture
def mock():
    return MockProvider()


@pytest.fixture
def client(settings, mock):
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(svc)) as c:
        yield c


def _upload(client, pages=("Prefill is parallel", "Decode is memory bound"), name="LLM Inference.pdf"):
    r = client.post("/api/projects", files={"file": (name, _pdf(pages), "application/pdf")})
    assert r.status_code == 201, r.text
    return r.json()


def test_health_reports_missing_key(client):
    body = client.get("/api/health").json()
    assert body["ok"] and not body["llm_configured"] and not body["speech_configured"]
    assert body["models"]["teacher_fast"] == "mock-teacher" and body["models"]["assessor_fast"] == "mock-teacher"


def test_upload_list_detail_and_slide_png(client):
    created = _upload(client)
    assert created["total_slides"] == 2 and created["project_id"].startswith("llm-inference-")
    assert created["title"] == "LLM Inference"
    assert [p["project_id"] for p in client.get("/api/projects").json()] == [created["project_id"]]
    detail = client.get(f"/api/projects/{created['project_id']}").json()
    assert [s["index"] for s in detail["slides"]] == [0, 1]
    assert "Decode is memory bound" in detail["slides"][1]["text"]
    png = client.get(f"/api/projects/{created['project_id']}/slides/1.png")
    assert png.headers["content-type"] == "image/png" and Image.open(io.BytesIO(png.content)).format == "PNG"
    assert client.get(f"/api/projects/{created['project_id']}/slides/5.png").status_code == 404
    assert client.get("/api/projects/nope").status_code == 404


def test_upload_rejects_bad_files(client, monkeypatch):
    assert client.post("/api/projects", files={"file": ("notes.txt", b"hi", "text/plain")}).status_code == 415
    assert client.post("/api/projects", files={"file": ("bad.pdf", b"not a pdf", "application/pdf")}).status_code == 422
    monkeypatch.setattr(pptx_mod, "find_soffice", lambda: None)
    r = client.post("/api/projects", files={"file": ("deck.pptx", b"PK..", "application/octet-stream")})
    assert r.status_code == 501 and "LibreOffice" in r.json()["detail"]


def _receive_until(ws, kind):
    seen = []
    while True:
        msg = json.loads(ws.receive_text())
        seen.append(msg)
        if msg["type"] == kind:
            return seen


def test_websocket_text_turn(client, mock):
    project = _upload(client)
    mock.push(reply("Decode rereads all the weights for every token. So memory bandwidth sets its speed."))
    with client.websocket_connect(f"/api/session?project_id={project['project_id']}") as ws:
        info = json.loads(ws.receive_text())
        assert info["type"] == "session" and info["total_slides"] == 2 and info["mode"] == "CALIBRATE"
        ws.send_text(json.dumps({"type": "mode", "mode": "EXPLAIN"}))
        assert json.loads(ws.receive_text())["type"] == "state"
        ws.send_text(json.dumps({"type": "text", "text": "why is decode slow?"}))
        seen = _receive_until(ws, "turn_end")
    kinds = [m["type"] for m in seen]
    assert kinds[0] == "transcript" and kinds.count("sentence") == 2 and "audio" in kinds
    audio = next(m for m in seen if m["type"] == "audio")
    assert audio["sample_rate"] == 24000 and len(base64.b64decode(audio["data"])) > 0


def test_websocket_rejects_bad_messages_and_unknown_project(client):
    project = _upload(client)
    with client.websocket_connect(f"/api/session?project_id={project['project_id']}") as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "slide", "index": -1}))
        assert json.loads(ws.receive_text())["type"] == "error"
        ws.send_text("not json")
        assert json.loads(ws.receive_text())["type"] == "error"
        ws.send_text(json.dumps({"type": "whiteboard", "png": "%%%"}))
        assert json.loads(ws.receive_text())["type"] == "error"
    with client.websocket_connect("/api/session?project_id=missing") as ws:
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "error" and msg["fatal"]


def test_real_wiring_without_api_key_reports_clear_errors(settings):
    """No mocks: real router and real speech factory, no GEMINI_API_KEY."""
    with TestClient(create_app(Services.from_settings(settings.model_copy(update={"llm_provider": "gemini"})))) as c:
        project = _upload(c)
        with c.websocket_connect(f"/api/session?project_id={project['project_id']}") as ws:
            ws.receive_text()
            ws.send_text(json.dumps({"type": "text", "text": "hello"}))
            seen = _receive_until(ws, "error")
            assert "GEMINI_API_KEY" in seen[-1]["message"]
            ws.send_text(json.dumps({"type": "utterance", "mime_type": "audio/wav", "data": base64.b64encode(b"RIFF").decode()}))
            seen = _receive_until(ws, "error")
            assert "GEMINI_API_KEY" in seen[-1]["message"]


def test_curriculum_endpoints(client, mock):
    from tests.test_curriculum import CHECKPOINT, SYLLABUS, by_prompt

    pid = _upload(client, pages=("KV cache grows linearly", "Still KV", "Batching", "More batching"))["project_id"]
    mock.push(reply(json.dumps(SYLLABUS)))
    assert [c["chapter_id"] for c in client.post(f"/api/projects/{pid}/syllabus").json()] == ["ch_1", "ch_2"]
    assert client.put(f"/api/projects/{pid}/calibration", json={"target_depth": "math"}).json()["target_depth"] == "math"
    assert client.put(f"/api/projects/{pid}/chapters/ch_2/depth", json={"depth": "intuition"}).json()["depth"] == "intuition"
    assert client.put(f"/api/projects/{pid}/chapters/nope/depth", json={"depth": "math"}).status_code == 409
    assert client.put(f"/api/projects/{pid}/calibration", json={"target_depth": "deep"}).status_code == 422
    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["target_depth"] == "math" and not detail["exam_unlocked"] and len(detail["syllabus"]) == 2

    mock.push(reply(json.dumps(CHECKPOINT)))
    a = client.post(f"/api/projects/{pid}/chapters/ch_1/checkpoint").json()
    assert "rubric" not in a["items"][0] and "answers" not in a["items"][0]
    fb = a["items"][0]
    mock.push(by_prompt(("Why does", {"score": 1, "feedback": "ok"})))
    graded = client.post(f"/api/projects/{pid}/assignments/{a['assignment_id']}/submit",
                         json={"answers": {fb["id"]: {"blanks": {fb["blank_ids"][0]: "linearly"}}}}).json()
    assert graded["status"] == "graded" and graded["items"][0]["answers"] == {fb["blank_ids"][0]: "linearly"}
    assert client.get(f"/api/projects/{pid}/assignments").json()[0]["status"] == "graded"
    assert client.post(f"/api/projects/{pid}/exam").status_code == 409


def test_curriculum_without_api_key_is_503(settings):
    with TestClient(create_app(Services.from_settings(settings.model_copy(update={"llm_provider": "gemini"})))) as c:
        pid = _upload(c)["project_id"]
        r = c.post(f"/api/projects/{pid}/syllabus")
        assert r.status_code == 503 and "GEMINI_API_KEY" in r.json()["detail"]


def test_usage_endpoint_and_phase3_fields(client):
    pid = client.post("/api/projects", files={"file": ("deck.pdf", _pdf(["Locks"]), "application/pdf")}).json()["project_id"]
    detail = client.get(f"/api/projects/{pid}").json()
    assert detail["notes_markdown"] == "" and detail["citations"] == [] and detail["diagrams"] == []
    usage = client.get(f"/api/projects/{pid}/usage").json()
    assert usage["calls"] == 0 and usage["sessions"] == []
    assert client.get("/api/projects/nope/usage").status_code == 404


def test_failed_upload_leaves_no_orphan_and_delete_removes_project(client):
    assert client.post("/api/projects", files={"file": ("bad.pdf", b"not-a-pdf", "application/pdf")}).status_code == 422
    assert client.get("/api/projects").json() == []

    pid = _upload(client)["project_id"]
    assert client.delete(f"/api/projects/{pid}").status_code == 204
    assert client.get("/api/projects").json() == []
    assert client.get(f"/api/projects/{pid}").status_code == 404
    assert client.delete(f"/api/projects/{pid}").status_code == 404


def test_submit_rejects_invalid_base64_with_422(client, mock):
    from tests.test_curriculum import CHECKPOINT, SYLLABUS

    pid = _upload(client)["project_id"]
    mock.push(reply(json.dumps(SYLLABUS)))
    client.post(f"/api/projects/{pid}/syllabus")
    mock.push(reply(json.dumps(CHECKPOINT)))
    a = client.post(f"/api/projects/{pid}/chapters/ch_1/checkpoint").json()
    wb = a["items"][2]
    r = client.post(f"/api/projects/{pid}/assignments/{a['assignment_id']}/submit",
                    json={"answers": {wb["id"]: {"png": "!!!not-base64!!!"}}})
    assert r.status_code == 422 and "base64" in r.json()["detail"].lower()


def test_websocket_rejects_oversized_messages(client, monkeypatch):
    from backend.api import ws as ws_mod

    monkeypatch.setattr(ws_mod, "MAX_WS_MESSAGE_CHARS", 128)
    project = _upload(client)
    with client.websocket_connect(f"/api/session?project_id={project['project_id']}") as ws:
        ws.receive_text()
        ws.send_text(json.dumps({"type": "text", "text": "x" * 200}))
        err = json.loads(ws.receive_text())
        assert err["type"] == "error" and "large" in err["message"].lower()
        ws.send_text(json.dumps({"type": "mode", "mode": "EXPLAIN"}))
        assert json.loads(ws.receive_text())["type"] == "state"


def test_multifile_upload_merges_pages_and_renames(client):
    r = client.post(
        "/api/projects",
        files=[
            ("files", ("slides.pdf", _pdf(["Credit Default Swaps", "Pricing CDS"]), "application/pdf")),
            ("files", ("part2.pdf", _pdf(["Hazard Rates"]), "application/pdf")),
        ],
    )
    assert r.status_code == 201, r.text
    created = r.json()
    assert created["total_slides"] == 3
    assert created["title"] == "Credit Default Swaps"
    pid = created["project_id"]
    detail = client.get(f"/api/projects/{pid}").json()
    assert [s["index"] for s in detail["slides"]] == [0, 1, 2]
    assert "Hazard Rates" in detail["slides"][2]["text"]

    renamed = client.patch(f"/api/projects/{pid}", json={"title": "Fixed Income: CDS"})
    assert renamed.status_code == 200 and renamed.json()["title"] == "Fixed Income: CDS"
    assert client.patch(f"/api/projects/{pid}", json={"title": "   "}).status_code == 422
    assert client.patch("/api/projects/missing", json={"title": "Anything"}).status_code == 404

