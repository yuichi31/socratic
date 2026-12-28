"""Folders: a thing is in one place at most, nothing is lost with a folder, and sorting only proposes."""

import json

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.library.folders import COLORS
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.skills.tree import PlannedSkill, SkillTree, sound
from backend.state.models import SyllabusNode
from tests.fakes import FakeSTT, FakeTTS


@pytest.fixture
def app(settings):
    said: list[str] = []
    answers: list[str] = []

    def answer(call):
        said.append(call.messages[0].parts[0].text)
        return reply(answers.pop(0))

    services = Services.from_settings(settings, router=ModelRouter(settings, providers={"mock": MockProvider([answer] * 20)}), stt=FakeSTT(), tts=FakeTTS())
    client = TestClient(create_app(services))
    client.said, client.answers, client.services = said, answers, services
    for pid, title, ideas in (("eig", "Eigenvectors", ["Matrix"]), ("bond", "Bond prices", ["Coupon"]), ("bayes", "Bayes", ["Prior"])):
        services.state.create_project(pid, "local", title=title, total_slides=2)
        services.state.update_project("local", pid, lambda p, ideas=ideas: setattr(p, "syllabus", [
            SyllabusNode(chapter_id="c", title="C", slide_range=(0, 1), key_concepts=ideas)]))
    skills = sound([PlannedSkill(key=k, name=k) for k in ("Limits", "Slopes", "Areas", "Series")])
    services.trees.add("local", SkillTree(tree_id="tree_1", goal="calculus", title="Calculus", skills=skills, created_at="now"))
    return client


def _by_name(folders):
    return {f["name"]: f for f in folders}


def test_a_thing_is_in_one_folder_at_most(app):
    maths = app.post("/api/folders", json={"name": "  Maths ", "items": ["eig", "tree_1"]}).json()[0]
    assert maths["name"] == "Maths" and set(maths["items"]) == {"eig", "tree_1"}
    now = _by_name(app.post("/api/folders", json={"name": "Finance", "items": ["bond", "eig"]}).json())
    assert set(now["Finance"]["items"]) == {"bond", "eig"} and now["Maths"]["items"] == ["tree_1"]
    assert now["Finance"]["color"] != now["Maths"]["color"]
    now = _by_name(app.post("/api/folders/move", json={"items": ["eig"], "folder_id": None}).json())
    assert now["Finance"]["items"] == ["bond"]
    assert app.post("/api/folders/move", json={"items": ["eig"], "folder_id": "gone"}).status_code == 404


def test_deleting_a_folder_keeps_what_was_in_it_and_the_other_way_round(app):
    fid = app.post("/api/folders", json={"name": "Maths", "items": ["eig", "tree_1"]}).json()[0]["folder_id"]
    assert app.delete("/api/projects/eig").status_code == 204 and app.delete("/api/trees/tree_1").status_code == 204
    assert app.get("/api/folders").json()[0]["items"] == []
    app.post("/api/folders/move", json={"items": ["bond"], "folder_id": fid})
    assert app.delete(f"/api/folders/{fid}").json() == []
    assert app.get("/api/projects/bond").status_code == 200 and app.services.folders.of("local", "bond") is None
    assert app.delete(f"/api/folders/{fid}").status_code == 404


def test_names_are_not_used_twice(app):
    a = app.post("/api/folders", json={"name": "Maths"}).json()[0]
    b = _by_name(app.post("/api/folders", json={"name": "Art"}).json())["Art"]
    assert app.post("/api/folders", json={"name": "maths"}).status_code == 409
    assert app.patch(f"/api/folders/{b['folder_id']}", json={"name": "MATHS"}).status_code == 409
    changed = _by_name(app.patch(f"/api/folders/{a['folder_id']}", json={"name": "maths", "color": 4}).json())
    assert changed["maths"]["color"] == 4
    assert app.post("/api/folders", json={"name": "   "}).status_code == 422


def test_colours_differ_while_there_are_enough(app):
    for n in range(COLORS):
        folders = app.post("/api/folders", json={"name": f"Folder {n}"}).json()
    assert len({f["color"] for f in folders}) == COLORS


def test_sorting_proposes_and_moves_nothing_until_told(app):
    maths = app.post("/api/folders", json={"name": "Maths", "items": ["eig"]}).json()[0]
    # A folder that exists under another spelling, a number that isn't there, one topic named twice, and an empty pile.
    app.answers.append(json.dumps({"folders": [
        {"name": "maths: Eigenvectors", "numbers": [1, 9]}, {"name": "finance", "numbers": [2]}, {"name": "Money", "numbers": [2]}, {"name": "Art", "numbers": []},
        {"name": "Mathematics of data", "numbers": [3]}]}))
    piles = app.post("/api/folders/proposal").json()
    assert "2. Bond prices (Coupon)" in app.said[0] and "Eigenvectors" in app.said[0].split("Folders they have")[1]
    assert [(p["name"], p["folder_id"], p["items"]) for p in piles[:2]] == [("Maths", maths["folder_id"], ["bayes"]), ("Finance", None, ["bond"])]
    assert piles[2]["items"] == ["tree_1"]
    assert app.get("/api/folders").json()[0]["items"] == ["eig"]
    now = _by_name(app.post("/api/folders/sort", json={"piles": piles}).json())
    assert set(now["Maths"]["items"]) == {"eig", "bayes"} and now["Finance"]["items"] == ["bond"]
    again = _by_name(app.post("/api/folders/sort", json={"piles": piles}).json())  # sent twice
    assert set(again) == set(now)
    assert app.post("/api/folders/proposal").json() == []  # nothing is loose: no model call
    assert len(app.said) == 1


def test_a_folder_that_is_gone_costs_nothing(app):
    from backend.api.projects import file_away

    file_away(app.services, "bond", "fld_gone")
    fid = app.post("/api/folders", json={"name": "Maths"}).json()[0]["folder_id"]
    file_away(app.services, "bond", fid)
    assert app.services.folders.of("local", "bond") == fid


def test_what_was_worked_on_last_comes_first(app):
    app.services.state.update_project("local", "bond", lambda p: setattr(p, "last_slide_index", 1))
    app.services.state.update_project("local", "eig", lambda p: setattr(p, "last_slide_index", 1))
    assert [p["project_id"] for p in app.get("/api/projects").json()][:2] == ["eig", "bond"]
    app.services.trees.add("local", SkillTree(tree_id="tree_2", goal="b", title="B", skills=sound([PlannedSkill(key=k, name=k) for k in "WXYZ"]), created_at="2026-01-01"))
    app.patch("/api/trees/tree_1", json={"title": "Calculus one"})
    trees = app.get("/api/trees").json()
    assert [t["tree_id"] for t in trees] == ["tree_1", "tree_2"] and trees[0]["touched_at"]
