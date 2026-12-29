"""Tests for subtopic concept scoring, readiness analytics, misconception resolution, live slide annotations, and Scribe diagram notes."""

from __future__ import annotations

import json

from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.curriculum.progress import (
    known_share,
    record_concept_evidence,
    record_misconception,
    resolve_misconception,
    update_mastery,
)
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply, tool_call
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ConceptMastery, ProjectState, SyllabusNode
from backend.workers.scribe import merge_diagram_note
from tests.fakes import FakeSTT, FakeTTS, upload_project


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
    # A description still finds its concept, and a name from nowhere doesn't become one.
    said = record_concept_evidence(project, "ch_1", "Thinks a higher recovery value makes the spread wider", 0.3)
    assert said["concept_id"] == res2["concept_id"]
    assert record_concept_evidence(project, "ch_1", "arbitrage", 0.9)["status"] == "no_match"
    assert [c.name for c in project.syllabus[0].concepts] == ["Hazard Rate", "Recovery Value", "Upfront Spread"]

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


def test_an_idea_nobody_asked_about_is_not_known():
    def chapter(cid, *scores, **more):
        ideas = [ConceptMastery(concept_id=f"{cid}{i}", name=f"idea {i}", score=s, attempts=int(s > 0)) for i, s in enumerate(scores)]
        return SyllabusNode(chapter_id=cid, title=cid, slide_range=(0, 1), concepts=ideas, **more)

    def known(*chapters):
        return known_share(ProjectState(user_id="local", project_id="p", title="T", total_slides=4, syllabus=list(chapters)))

    assert known() == 0
    # one good answer in a chapter of four: a quarter of it, whatever the chapter's own score says
    assert known(chapter("a", 100, 0, 0, 0, mastery_status="in_progress", mastery_score=100)) == 25
    assert known(chapter("a", 100, 100), chapter("b", 0, 0)) == 50
    assert known(chapter("a", 90, 0, mastery_status="mastered", mastery_score=88)) == 88  # a passed test counts as it is


def test_resolve_misconception_endpoint_and_live_slide_annotation_ws(settings):
    mock = MockProvider()
    mock.push(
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
        pid = upload_project(client, ["Hazard Rate: default intensity", "Spread: running leg"], "Credit Derivatives.pdf")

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
