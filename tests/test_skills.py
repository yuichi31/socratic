"""Skill trees: a planned tree always holds, evidence from anywhere counts, and placement asks as little as it can."""

import json
import random

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.curriculum.models import Answer, AssignmentItem
from backend.curriculum.progress import record_concept_evidence, sync_chapter_concepts
from backend.knowledge.graph import build_map
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.skills import placement
from backend.skills.service import SkillService
from backend.skills.standing import read_tree
from backend.skills.tree import PlannedSkill, Skill, SkillTree, UnusableTree, carry_over, levels, sound, under
from backend.state.models import ProjectState, SyllabusNode
from tests.fakes import FakeSTT, FakeTTS

NEEDS = {"Slopes": [], "Vectors": [], "Loss": [], "Chain rule": ["Slopes"], "Gradients": ["Slopes", "Vectors"],
         "Gradient descent": ["Gradients", "Loss"], "Backprop": ["Chain rule", "Gradients"], "Train a network": ["Backprop", "Gradient descent"]}


def _planned(needs: dict[str, list[str]] = NEEDS) -> list[PlannedSkill]:
    return [PlannedSkill(key=n, name=n, gist=f"use {n}", concepts=[n], needs=own) for n, own in needs.items()]


def _probe(correct: int = 0) -> AssignmentItem:
    return AssignmentItem(id="p", kind="mcq", prompt="Which?", options=["a", "b", "c"], correct=correct, explanations=["because", "", ""])


def _tree(needs: dict[str, list[str]] = NEEDS) -> SkillTree:
    skills = sound(_planned(needs))
    for s in skills:
        s.probe = _probe()
    return SkillTree(tree_id="t", goal="train a network", title="Networks", skills=skills)


EMPTY = build_map([])


# --- the plan ---


def test_a_sound_plan_is_kept_as_it_is():
    skills = {s.name: s for s in sound(_planned())}
    assert list(skills)[-1] == "Train a network" and skills["Backprop"].needs == ["chain-rule", "gradients"]
    assert levels({s.id: s.needs for s in skills.values()})["train-a-network"] == 3


def test_a_broken_plan_is_repaired():
    needs = {**{k: list(v) for k, v in NEEDS.items()}, "Slopes": ["Backprop"], "Side quest": ["Vectors"], "Lonely": [], "gradient": []}
    needs["Train a network"] += ["Slopes", "No such thing"]
    skills = sound(_planned(needs))
    by = {s.name: s for s in skills}
    assert "gradient" not in by  # the same skill twice
    needs_of = {s.id: s.needs for s in skills}
    under(needs_of)  # raises RecursionError on a cycle
    assert "slopes" not in by["Train a network"].needs  # it comes with Backprop
    top = [s for s in skills if not any(s.id in o.needs for o in skills)]
    assert [s.name for s in top] == ["Train a network"] and len(under(needs_of)[top[0].id]) == len(skills) - 1


@pytest.mark.parametrize("seed", range(40))
def test_any_plan_becomes_one_tree_with_one_goal(seed):
    rng = random.Random(seed)
    names = [f"Idea {chr(65 + i)}{i}" for i in range(rng.randint(5, 24))]
    skills = sound([PlannedSkill(key=n, name=n, needs=rng.sample(names, rng.randint(0, 4))) for n in names])
    needs = {s.id: s.needs for s in skills}
    beneath = under(needs)
    assert len(beneath[skills[-1].id]) == len(skills) - 1
    for s in skills:
        assert not any(a in beneath[b] for a in s.needs for b in s.needs if a != b)  # only direct needs


def test_too_small_a_plan_is_refused():
    with pytest.raises(UnusableTree):
        sound(_planned({"A": [], "B": ["A"]}))


def test_a_changed_plan_keeps_what_was_learned():
    old = _tree()
    old.skill("chain-rule").project_id = "p1"
    old.skill("gradients").probed = True
    new = sound(_planned({"Slopes": [], "The chain rule": ["Slopes"], "Gradients": ["Slopes"], "Momentum": ["Gradients"], "Train a network": ["Momentum", "The chain rule"]}))
    carry_over(old.skills, new)
    by = {s.name: s for s in new}
    assert by["The chain rule"].project_id == "p1" and by["Gradients"].probed and by["Momentum"].probe is None


# --- what the student has ---


def _topic(pid: str, scores: dict[str, float]) -> ProjectState:
    node = SyllabusNode(chapter_id="ch_1", title="Part 1", slide_range=(0, 5), key_concepts=list(scores))
    project = ProjectState(project_id=pid, title=f"Topic {pid}", total_slides=6, syllabus=[node])
    sync_chapter_concepts(node)
    for name, value in scores.items():
        if value >= 0:
            record_concept_evidence(project, "ch_1", name, value)
    return project


def _views(tree, *topics):
    view = read_tree(tree, build_map(list(topics)))
    return view, {v.name: v for v in view.skills}


def test_a_new_tree_starts_at_the_ground():
    view, by = _views(_tree())
    assert {n for n, v in by.items() if v.ready} == {"Slopes", "Vectors", "Loss"}
    assert view.next_id == "slopes" and view.solid == 0 and not view.placed and view.unknown == 8  # the one most others wait for
    assert by["Backprop"].missing == ["chain-rule", "gradients"]


def test_what_another_lecture_showed_counts():
    view, by = _views(_tree(), _topic("calc", {"slope": 0.95, "vector": 0.2, "limit": -1}))
    assert (by["Slopes"].tier, by["Slopes"].because) == ("solid", "lessons")
    assert by["Slopes"].met[0].topic == "Topic calc" and by["Vectors"].tier == "shaky"
    assert by["Chain rule"].ready and not by["Gradients"].ready


def test_a_right_answer_shows_what_it_rests_on():
    tree = _tree()
    tree.skill("backprop").probed = True
    view, by = _views(tree)
    assert by["Backprop"].because == "placement" and by["Backprop"].tier == "growing"
    assert {by[n].because for n in ("Chain rule", "Gradients", "Slopes", "Vectors")} == {"above"}
    assert by["Slopes"].via == "Backprop" and by["Loss"].tier == "new" and view.next_id == "loss"


def _graded(tree, skill_id, score):
    from backend.curriculum.models import Assignment, ItemGrade

    tree.skill(skill_id).tests.append(Assignment(assignment_id=f"a{score}", kind="skill_test", title="x", items=[_probe()], status="graded", score=score,
                                                 grades=[ItemGrade(item_id="p", score=score, verdict="correct", feedback="")], created_at="now"))


def test_a_passed_test_is_solid_and_a_failed_one_is_not_talked_over():
    tree = _tree()
    _graded(tree, "backprop", 1.0)
    _graded(tree, "vectors", 0.2)
    _, by = _views(tree)
    assert by["Backprop"].tier == by["Chain rule"].tier == "solid" and by["Vectors"].tier == "shaky"
    _, by = _views(tree, _topic("la", {"Vectors": 0.95}))
    assert by["Vectors"].tier == "growing"  # better since, but the test has to say so
    _graded(tree, "vectors", 0.9)
    assert _views(tree)[1]["Vectors"].tier == "solid"


def test_one_missed_question_gives_way_to_a_passed_test_above_it():
    tree = _tree()
    tree.skill("slopes").probed = False
    tree.skill("chain-rule").probed = True
    assert _views(tree)[1]["Slopes"].tier == "new"
    _graded(tree, "chain-rule", 1.0)
    assert _views(tree)[1]["Slopes"].tier == "solid"


def test_a_lecture_made_for_a_skill_is_solid_once_most_of_it_was_asked_about():
    tree = _tree()
    tree.skill("loss").project_id = "l"
    assert _views(tree, _topic("l", {"squared error": -1, "cross entropy": -1}))[1]["Loss"].tier == "new"
    assert _views(tree, _topic("l", {"squared error": 0.95, "cross entropy": -1}))[1]["Loss"].tier == "growing"
    done = _views(tree, _topic("l", {"squared error": 0.95, "cross entropy": 0.9}))[1]["Loss"]
    assert (done.tier, done.project_id) == ("solid", "l")
    assert _views(tree)[1]["Loss"].project_id is None  # deleted since


# --- placement ---


def _place(tree: SkillTree, has: set[str]) -> int:
    while (skill := placement.next_question(tree, set())) is not None:
        skill.probed = skill.id in has
    return placement.asked(tree)


def test_placement_finds_where_someone_stands_in_few_questions():
    asked, right, total = [], 0, 0
    for seed in range(120):
        rng = random.Random(seed)
        names = [f"Idea {chr(65 + i)}{i}" for i in range(rng.randint(10, 16))]
        plan = [PlannedSkill(key=n, name=n, needs=rng.sample(names[max(0, i - 5):i], min(i, rng.randint(1, 2))) if i > 2 else []) for i, n in enumerate(names)]
        tree = SkillTree(tree_id="t", goal="g", title="g", skills=sound(plan))
        for s in tree.skills:
            s.probe = _probe()
        beneath = under({s.id: s.needs for s in tree.skills})
        start = rng.sample(tree.skills, rng.randint(0, 3))
        has = {s.id for s in start} | {i for s in start for i in beneath[s.id]}  # who has a skill has what is under it
        asked.append(_place(tree, has))
        shown = {v.id for v in read_tree(tree, EMPTY).skills if v.tier != "new"}
        right += sum((s.id in shown) == (s.id in has) for s in tree.skills)
        total += len(tree.skills)
    assert max(asked) <= placement.MAX_QUESTIONS and sum(asked) / len(asked) < 5.5
    assert right / total > 0.95, right / total


def test_placement_asks_nothing_it_already_knows():
    tree = _tree()
    first = placement.next_question(tree, {"backprop"})
    assert first.id in ("loss", "gradient-descent", "train-a-network")
    assert placement.next_question(tree, {s.id for s in tree.skills}) is None


# --- through the API ---

TREE = json.dumps({"title": "Train a network", "skills": [p.model_dump() for p in _planned()]})
PROBES = json.dumps({"questions": [
    *({"skill": s.id, "question": f"What about {s.name}?", "options": ["yes", "no", "maybe"], "correct": 0, "why": "It is."} for s in sound(_planned())),
    {"skill": "nobody", "question": "?", "options": ["a", "b", "c"], "correct": 0, "why": ""}]})


def _item(kind: str, n: int) -> dict:
    mcq = kind == "mcq"
    return {"kind": kind, "prompt": f"Question {n}", "difficulty": n, "concept": "Slopes", "rubric": "" if mcq else "says why",
            "options": ["one", "two", "three"] if mcq else [], "correct": 0 if mcq else -1,
            "explanations": ["right", "no", "no"] if mcq else [], "option_misconceptions": []}


TEST = json.dumps({"title": "x", "items": [_item("mcq", 1), _item("mcq", 2), _item("short_answer", 3)]})
GRADE = json.dumps({"score": 0.9, "feedback": "Good."})


@pytest.fixture
def app(settings):
    said: list[str] = []

    def answer(call):
        purpose = call.messages[0].parts[0].text
        said.append(purpose)
        return reply(TREE if "skill tree that leads" in purpose else PROBES if "multiple-choice question for each" in purpose
                     else TEST if "settle whether a student has this skill" in purpose else GRADE)

    provider = MockProvider([answer] * 60)
    services = Services.from_settings(settings, router=ModelRouter(settings, providers={"mock": provider}), stt=FakeSTT(), tts=FakeTTS())
    client = TestClient(create_app(services))
    client.said, client.services = said, services
    return client


def test_from_a_goal_to_a_first_step(app):
    made = app.post("/api/trees", json={"goal": "train a network"})
    assert made.status_code == 201, made.text
    tree = made.json()
    assert tree["title"] == "Train a network" and len(tree["skills"]) == 8 and tree["skills"][-1]["name"] == "Train a network"
    assert [t["tree_id"] for t in app.get("/api/trees").json()] == [tree["tree_id"]]
    assert app.get(f"/api/trees/{tree['tree_id']}").json() == tree
    assert app.delete(f"/api/trees/{tree['tree_id']}").status_code == 204
    assert app.get(f"/api/trees/{tree['tree_id']}").status_code == 404


def test_placement_over_the_api_hides_the_answer_and_moves_the_tree(app):
    tid = app.post("/api/trees", json={"goal": "train a network"}).json()["tree_id"]
    out = app.post(f"/api/trees/{tid}/placement").json()
    q = out["question"]
    assert "correct" not in q and q["number"] == 1 and len(q["options"]) == 3
    app.post(f"/api/trees/{tid}/placement")  # written once
    assert sum("multiple-choice question for each" in s for s in app.said) == 1
    out = app.post(f"/api/trees/{tid}/placement/{q['skill_id']}", json={"choice": q["options"].index("yes")}).json()
    assert out["answer"] == {"right": True, "correct": q["options"].index("yes"), "why": "It is."}
    assert out["tree"]["placed"] and any(s["because"] == "above" for s in out["tree"]["skills"])
    again = app.post(f"/api/trees/{tid}/placement/{q['skill_id']}", json={"choice": None}).json()
    assert again["answer"]["right"]  # the first answer counts
    while (q := out["question"]) is not None:
        out = app.post(f"/api/trees/{tid}/placement/{q['skill_id']}", json={"choice": None}).json()
        assert not out["answer"]["right"]
    assert app.get(f"/api/trees/{tid}").json()["unknown"] == 0


def test_a_test_makes_a_skill_solid_and_tells_its_lecture(app):
    tid = app.post("/api/trees", json={"goal": "train a network"}).json()["tree_id"]
    svc = app.services
    svc.state.create_project("lec", "local", title="Slopes", total_slides=3)
    svc.state.update_project("local", "lec", lambda p: setattr(p, "syllabus", [SyllabusNode(chapter_id="c", title="C", slide_range=(0, 2), key_concepts=["Slopes"])]))
    SkillService(svc).attach(tid, "slopes", "lec")
    assert app.get("/api/projects/lec").json()["skill"] == {"tree_id": tid, "skill_id": "slopes", "name": "Slopes", "goal": "Train a network"}

    test = app.post(f"/api/trees/{tid}/skills/slopes/test").json()
    assert [i["kind"] for i in test["items"]] == ["mcq", "mcq", "short_answer"] and "correct" not in test["items"][0]
    assert app.post(f"/api/trees/{tid}/skills/slopes/test").json() == test  # the same open one
    answers = {i["id"]: {"choice": i["options"].index("one")} if i["kind"] == "mcq" else {"text": "because"} for i in test["items"]}
    done = app.post(f"/api/trees/{tid}/skills/slopes/test/{test['assignment_id']}", json={"answers": answers}).json()
    assert done["test"]["score"] > 0.9 and done["test"]["items"][0]["correct"] is not None
    slopes = next(s for s in done["tree"]["skills"] if s["id"] == "slopes")
    assert (slopes["tier"], slopes["because"]) == ("solid", "test")
    assert svc.state.get_project("local", "lec").syllabus[0].concepts[0].attempts == 3
    assert app.post(f"/api/trees/{tid}/skills/slopes/test/{test['assignment_id']}", json={"answers": {}}).status_code == 409


def test_a_lecture_for_a_skill_knows_its_place(app):
    tid = app.post("/api/trees", json={"goal": "train a network"}).json()["tree_id"]
    trees = SkillService(app.services)
    trees.s.trees.update("local", tid, lambda t: setattr(t.skill("gradients"), "probed", False) or setattr(t.skill("gradients"), "probe", _probe()))
    title, topic, student = trees.lecture_for(tid, "gradients")
    assert title == "Gradients" and "don't teach them: Gradient descent, Backprop" in topic and "train a network" in topic
    assert "already covered Slopes, Vectors" in student and 'could not answer this: "Which?"' in student
    assert app.post("/api/projects/generate", json={"skill": {"tree_id": tid, "skill_id": "gone"}}).status_code == 404


def test_a_change_keeps_progress(app):
    tid = app.post("/api/trees", json={"goal": "train a network"}).json()["tree_id"]
    app.services.trees.update("local", tid, lambda t: setattr(t.skill("slopes"), "probed", True))
    out = app.post(f"/api/trees/{tid}/adjust", json={"change": "less maths"}).json()
    assert next(s for s in out["skills"] if s["id"] == "slopes")["tier"] == "growing"
    assert "less maths" in app.said[-1] and "THE TREE THEY HAVE NOW" in app.said[-1]


def test_an_unusable_plan_says_so(settings):
    provider = MockProvider([reply(json.dumps({"title": "x", "skills": []}))])
    client = TestClient(create_app(Services.from_settings(settings, router=ModelRouter(settings, providers={"mock": provider}), stt=FakeSTT(), tts=FakeTTS())))
    r = client.post("/api/trees", json={"goal": "anything"})
    assert r.status_code == 502 and "Try again" in r.json()["detail"]
