"""Tests for subtopic concept scoring, readiness analytics, misconception resolution, live slide annotations, and Scribe diagram notes."""

from __future__ import annotations

import json

from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.curriculum.progress import (
    record_concept_evidence,
    record_misconception,
    resolve_misconception,
    update_mastery,
)
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SyllabusNode
from backend.workers.scribe import merge_diagram_note
from tests.fakes import FakeSTT, FakeTTS


def test_concept_scoring_readiness_and_misconception_resolution():
    project = ProjectState(
        project_id="p1",
        title="Credit Derivatives",
        syllabus=[
            SyllabusNode(
                chapter_id="ch_1",
                title="CDS Pricing",
                slide_range=(0, 3),
                key_concepts=["Hazard Rate", "Recovery Value", "Upfront Spread"],
            )
        ],
    )
    res1 = record_concept_evidence(project, "ch_1", "Hazard Rate", 0.9)
    assert res1["status"] == "updated" and res1["score"] == 90
    res2 = record_concept_evidence(project, "ch_1", "Recovery Value", 0.3)
    assert res2["score"] == 30
    assert project.syllabus[0].mastery_status == "in_progress"

    logged = record_misconception(project, "ch_1", "Recovery Value", "Assumed higher recovery widens CDS spread")
    assert logged["status"] == "logged"
    before = project.readiness_summary()
    assert before.open_misconceptions == 1
    assert before.concepts_total == 3 and before.concepts_mastered == 1 and before.concepts_weak == 1

    resolve_misconception(project, logged["misconception_id"], True)
    after = project.readiness_summary()
    assert after.open_misconceptions == 0 and after.resolved_misconceptions == 1
    assert after.readiness_score > before.readiness_score

    status = update_mastery(project, "ch_1", 0.85)
    assert status == "mastered"
    assert project.syllabus[0].mastery_score >= 85


def test_resolve_misconception_endpoint_and_live_slide_annotation_ws(settings):
    mock = MockProvider()
    mock.push(
        reply(
            json.dumps(
                {
                    "title": "Credit Derivatives",
                    "slides": [
                        {
                            "heading": "Hazard Rate",
                            "subtitle": "Default intensity pricing",
                            "bullets": ["Hazard rate h drives protection leg"],
                            "formula_or_callout": "S = (1 - R) * h",
                            "takeaway": "Higher hazard widens spread",
                            "chapter_title": "Hazard Rate",
                            "key_concepts": ["Hazard rate", "Recovery value"],
                        },
                        {
                            "heading": "Running Spread",
                            "subtitle": "Risky annuity PV01",
                            "bullets": ["Fee leg pays quarterly"],
                            "formula_or_callout": "PV_fee = S * RPV01",
                            "takeaway": "Match fee and protection legs",
                            "chapter_title": "Hazard Rate",
                            "key_concepts": ["RPV01"],
                        },
                        {
                            "heading": "Settlement",
                            "subtitle": "Cash vs physical",
                            "bullets": ["Auction determines recovery"],
                            "formula_or_callout": "Payout = (1 - R) * N",
                            "takeaway": "Standardized ISDA auction",
                            "chapter_title": "Settlement",
                            "key_concepts": ["ISDA auction"],
                        },
                    ],
                }
            )
        ),
        tool_call(
            "annotate_slide",
            kind="circle",
            x=480,
            y=320,
            x2=240,
            y2=110,
            label="Hazard rate",
            color="red",
        ),
        reply("Look right here at the hazard rate term circled in red."),
    )
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(svc)) as client:
        r = client.post(
            "/api/projects/generate",
            json={"notes": "# Credit Derivatives\n\n## Hazard Rate\n- Default intensity\n\n## Spread\n- Running leg", "depth": "math"},
        )
        assert r.status_code == 201
        pid = r.json()["project_id"]

        svc.state.update_project(
            "local",
            pid,
            lambda p: record_misconception(p, "ch_1", "Hazard rate", "Confused physical vs risk-neutral probability"),
        )
        detail = client.get(f"/api/projects/{pid}").json()
        assert len(detail["misconceptions"]) == 1
        mid = detail["misconceptions"][0]["id"]

        res = client.post(f"/api/projects/{pid}/misconceptions/{mid}/resolve", json={"resolved": True})
        assert res.status_code == 200
        assert res.json()["open_misconceptions"] == 0
        assert res.json()["misconceptions"][0]["status"] == "resolved"

        with client.websocket_connect(f"/api/session?project_id={pid}") as ws:
            ws.receive_text()  # session
            ws.send_text(json.dumps({"type": "mode", "mode": "EXPLAIN"}))
            ws.receive_text()  # state
            ws.send_text(json.dumps({"type": "text", "text": "Where does hazard rate appear here?"}))
            seen = []
            while True:
                msg = json.loads(ws.receive_text())
                seen.append(msg)
                if msg["type"] == "turn_end":
                    break
        anns = [m for m in seen if m["type"] == "slide_annotation"]
        assert len(anns) == 1
        assert anns[0]["annotation"]["kind"] == "circle"
        assert anns[0]["annotation"]["label"] == "Hazard rate"


def test_merge_diagram_note_appends_once():
    md = "## Basics\n- Idea one\n"
    diag = "flowchart LR\n  A[Spread] --> B[Hazard Rate]"
    once = merge_diagram_note(md, "Basics", diag)
    assert "```mermaid" in once and "Idea one" in once
    twice = merge_diagram_note(once, "Basics", diag)
    assert once == twice
