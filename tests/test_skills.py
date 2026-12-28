"""Skill trees: a planned tree always holds, evidence from anywhere counts, and placement asks as little as it can."""

import json
import random
from datetime import datetime, timedelta, timezone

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
from backend.skills.practice import pick
from backend.skills.tree import Check, PlannedSkill, Skill, SkillTree, UnusableTree, carry_over, graft, levels, sound, under, without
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


def test_a_new_lecture_proves_nothing_until_something_in_it_was_answered():
    """It shares an idea with another topic that went well; that alone must not mark its skill as under way."""
    tree = _tree()
    tree.skill("loss").project_id = "l"
    other, new = _topic("o", {"dot product": 0.95}), _topic("l", {"dot product": -1, "loss surface": -1})
    assert _views(tree, other, new)[1]["Loss"].tier == "new"


# --- practice and fading ---

NOW = datetime(2026, 6, 1, tzinfo=timezone.utc)


def _ago(days: float) -> str:
    return (NOW - timedelta(days=days)).isoformat(timespec="seconds")


def _at(tree, *topics):
    view = read_tree(tree, build_map(list(topics)), NOW)
    return view, {v.name: v for v in view.skills}


def test_practice_can_make_a_skill_solid_and_take_the_shine_off():
    tree = _tree()
    slopes = tree.skill("slopes")
    slopes.checks = [Check(at=_ago(3), score=1)]
    assert (_at(tree)[1]["Slopes"].tier, _at(tree)[1]["Slopes"].because) == ("growing", "practice")
    slopes.checks += [Check(at=_ago(2), score=0.9), Check(at=_ago(1), score=1)]
    assert _at(tree)[1]["Slopes"].tier == "solid"
    _graded(tree, "vectors", 1.0)
    tree.skill("vectors").tests[-1].graded_at = _ago(5)
    tree.skill("vectors").checks = [Check(at=_ago(1), score=0)]
    assert (_at(tree)[1]["Vectors"].tier, _at(tree)[1]["Vectors"].because) == ("growing", "practice")
    tree.skill("vectors").checks += [Check(at=_ago(0.5), score=1)]
    assert _at(tree)[1]["Vectors"].tier == "solid"  # right again: as it was


def test_a_slip_is_not_talked_over_by_what_rests_on_it():
    tree = _tree()
    _graded(tree, "chain-rule", 1.0)
    assert _at(tree)[1]["Slopes"].tier == "solid"
    tree.skill("slopes").checks = [Check(at=_ago(1), score=0)]
    assert _at(tree)[1]["Slopes"].tier == "shaky"


def test_what_is_not_used_fades_and_each_return_makes_it_last_longer():
    tree = _tree()
    _graded(tree, "slopes", 1.0)
    test = tree.skill("slopes").tests[-1]
    test.graded_at = _ago(9)
    assert not _at(tree)[1]["Slopes"].fading
    test.graded_at = _ago(12)
    view, by = _at(tree)
    assert by["Slopes"].fading and view.fading == 1 and by["Slopes"].tier == "solid"  # still theirs
    test.graded_at = _ago(40)
    tree.skill("slopes").checks = [Check(at=_ago(20), score=1)]
    assert not _at(tree)[1]["Slopes"].fading  # twice now, so for longer
    tree.skill("slopes").checks[-1].at = _ago(25)
    assert _at(tree)[1]["Slopes"].fading
    _graded(tree, "chain-rule", 1.0)
    tree.skill("chain-rule").tests[-1].graded_at = _ago(1)
    assert not _at(tree)[1]["Slopes"].fading  # using it keeps it fresh


def test_answers_in_lessons_fade_too():
    topic = _topic("calc", {"slope": 0.95})
    topic.syllabus[0].concepts[0].last_assessed_at = _ago(30)
    assert _at(_tree(), topic)[1]["Slopes"].fading
    topic.syllabus[0].concepts[0].last_assessed_at = _ago(2)
    assert not _at(_tree(), topic)[1]["Slopes"].fading


def test_practice_asks_about_what_needs_it_most():
    tree = _tree()
    assert pick(_at(tree)[0]) == []
    _graded(tree, "slopes", 1.0)
    tree.skill("slopes").tests[-1].graded_at = _ago(1)
    assert pick(_at(tree)[0]) == ["slopes"] * 3  # one skill still makes a round
    _graded(tree, "loss", 1.0)
    tree.skill("loss").tests[-1].graded_at = _ago(30)
    tree.skill("vectors").probed = True
    assert pick(_at(tree)[0]) == ["loss", "vectors", "slopes"]


def test_a_skill_knows_its_ideas_on_the_map():
    tree = _tree()
    tree.skill("slopes").concepts = ["Slope", "Tangent line"]
    slopes = _at(tree, _topic("calc", {"slope": 0.95, "limit": -1}))[1]["Slopes"]
    assert [(i.name, i.tier, i.on_map is not None) for i in slopes.ideas] == [("Slope", "solid", True), ("Tangent line", "new", False)]
    assert slopes.on_map == [slopes.ideas[0].on_map]


# --- changing a tree by hand ---


def test_a_new_skill_takes_its_place():
    tree = _tree()
    tree.skill("slopes").probed = True
    skills = graft(tree, [PlannedSkill(key="m", name="Momentum", gist="roll downhill", needs=["gradients"])], ["gradient-descent"])
    by = {s.name: s for s in skills}
    assert by["Momentum"].needs == ["gradients"] and "momentum" in by["Gradient descent"].needs and "gradients" not in by["Gradient descent"].needs
    assert skills[-1].name == "Train a network" and by["Slopes"].probed and len(skills) == 9
    loose = graft(tree, [PlannedSkill(key="h", name="Hardware")])
    assert "hardware" in loose[-1].needs  # nothing said where it leads, so it leads to the goal


@pytest.mark.parametrize("gone", ["slopes", "gradients", "backprop"])
def test_a_removed_skill_leaves_no_gap(gone):
    tree = _tree()
    skills = without(tree, gone)
    needs = {s.id: s.needs for s in skills}
    assert gone not in needs and not any(gone in n for n in needs.values())
    assert len(under(needs)["train-a-network"]) == len(skills) - 1 == 6
    if gone == "gradients":
        assert set(needs["backprop"]) >= {"chain-rule", "vectors"}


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
    extra: dict[str, str] = {}

    def answer(call):
        purpose = call.messages[0].parts[0].text
        said.append(purpose)
        for asks, says in extra.items():
            if asks in purpose:
                return reply(says)
        return reply(TREE if "skill tree that leads" in purpose else PROBES if "multiple-choice question for each" in purpose
                     else TEST if "settle whether a student has this skill" in purpose else GRADE)

    provider = MockProvider([answer] * 60)
    services = Services.from_settings(settings, router=ModelRouter(settings, providers={"mock": provider}), stt=FakeSTT(), tts=FakeTTS())
    client = TestClient(create_app(services))
    client.said, client.services, client.extra = said, services, extra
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


def _plant(app) -> str:
    return app.post("/api/trees", json={"goal": "train a network"}).json()["tree_id"]


def _of(tree, skill_id):
    return next(s for s in tree["skills"] if s["id"] == skill_id)


def test_adding_a_skill_of_your_own(app):
    tid = _plant(app)
    app.extra['They want to add: "how to stop overfitting"'] = json.dumps({"skill": {"key": "r", "name": "Regularization", "gist": "Keep it general",
                                                                          "concepts": ["Dropout"], "needs": ["loss"]}, "before": ["train-a-network", "nobody"]})
    out = app.post(f"/api/trees/{tid}/skills", json={"name": "how to stop overfitting"}).json()
    assert out["skill_id"] == "regularization" and _of(out["tree"], "regularization")["needs"] == ["loss"]
    assert "covers: Slopes" in app.said[-1]
    again = app.post(f"/api/trees/{tid}/skills", json={"name": "regularisation"})
    assert again.status_code == 409 and "in the tree already" in again.json()["detail"]


def test_editing_and_removing_skills(app):
    tid = _plant(app)
    assert app.patch(f"/api/trees/{tid}", json={"title": " My  network "}).json()["title"] == "My network"
    tree = app.patch(f"/api/trees/{tid}/skills/loss", json={"waived": True, "name": "Loss functions"}).json()
    loss = _of(tree, "loss")
    assert (loss["name"], loss["tier"], loss["because"], loss["waived"]) == ("Loss functions", "growing", "said", True)
    app.services.state.create_project("mine", "local", title="Mine", total_slides=2)
    app.services.state.update_project("local", "mine", lambda p: setattr(p, "syllabus", [SyllabusNode(chapter_id="c", title="C", slide_range=(0, 1), key_concepts=["Vector"])]))
    assert _of(app.patch(f"/api/trees/{tid}/skills/vectors", json={"project_id": "mine"}).json(), "vectors")["project_id"] == "mine"
    assert app.patch(f"/api/trees/{tid}/skills/vectors", json={"project_id": "gone"}).status_code == 404
    assert _of(app.patch(f"/api/trees/{tid}/skills/vectors", json={"project_id": ""}).json(), "vectors")["project_id"] is None
    assert all(s["id"] != "backprop" for s in app.delete(f"/api/trees/{tid}/skills/backprop").json()["skills"])
    assert app.delete(f"/api/trees/{tid}/skills/train-a-network").status_code == 409
    assert app.delete(f"/api/trees/{tid}/skills/nobody").status_code == 404


def test_practice_mixes_skills_and_counts_for_each(app):
    tid = _plant(app)
    assert app.post(f"/api/trees/{tid}/practice").status_code == 409  # nothing learned yet
    app.services.trees.update("local", tid, lambda t: [setattr(t.skill(i), "probed", True) for i in ("slopes", "vectors", "loss")] and None)
    items = [{**_item("mcq", 1), "concept": "slopes"}, {**_item("mcq", 1), "concept": "Vectors"}, {**_item("mcq", 1), "concept": "nothing here"},
             {**_item("short_answer", 2), "concept": "loss"}]
    app.extra["practises what they have learned"] = json.dumps({"title": "x", "items": items})
    round_ = app.post(f"/api/trees/{tid}/practice").json()
    assert [i["concept"] for i in round_["items"]] == ["Slopes", "Vectors", "Loss"] and round_["kind"] == "practice"
    assert app.post(f"/api/trees/{tid}/practice").json() == round_  # the open one
    answers = {i["id"]: {"text": "because"} if i["kind"] == "short_answer" else {"choice": i["options"].index("one" if i["concept"] == "Slopes" else "two")}
               for i in round_["items"]}
    done = app.post(f"/api/trees/{tid}/practice/{round_['assignment_id']}", json={"answers": answers}).json()
    assert sorted(done["skills"].values()) == ["loss", "slopes", "vectors"]
    assert (_of(done["tree"], "slopes")["tier"], _of(done["tree"], "vectors")["tier"]) == ("growing", "shaky")
    assert _of(done["tree"], "slopes")["seen_at"] and app.post(f"/api/trees/{tid}/practice/{round_['assignment_id']}", json={"answers": {}}).status_code == 409


def test_growing_past_the_goal(app):
    tid = _plant(app)
    app.services.trees.update("local", tid, lambda t: setattr(t.skill("loss"), "probed", True))
    app.extra["What could they go on to?"] = json.dumps({"goals": [{"goal": "Serve a model", "why": "you can train one"}] * 5})
    assert len(app.post(f"/api/trees/{tid}/ahead").json()) == 3
    app.extra['Now they want to go on, to: "Serve a model"'] = json.dumps({"title": "Serve a model", "skills": [
        {"key": "q", "name": "Quantization", "gist": "", "concepts": [], "needs": ["loss"]}, {"key": "again", "name": "Slope", "gist": "", "concepts": [], "needs": []},
        {"key": "s", "name": "Serve a model", "gist": "", "concepts": [], "needs": ["q"]}]})
    tree = app.post(f"/api/trees/{tid}/extend", json={"goal": "Serve a model"}).json()
    assert (tree["title"], tree["goal"], tree["skills"][-1]["name"], len(tree["skills"])) == ("Serve a model", "Serve a model", "Serve a model", 10)
    assert set(tree["skills"][-1]["needs"]) == {"train-a-network", "quantization"} and _of(tree, "loss")["tier"] == "growing"


def test_a_skills_lecture_is_kept_where_its_tree_is(app):
    fid = app.post("/api/folders", json={"name": "Machine learning"}).json()[0]["folder_id"]
    tid = app.post("/api/trees", json={"goal": "train a network", "folder_id": fid}).json()["tree_id"]
    assert app.get("/api/folders").json()[0]["items"] == [tid]


def test_an_unusable_plan_says_so(settings):
    provider = MockProvider([reply(json.dumps({"title": "x", "skills": []}))])
    client = TestClient(create_app(Services.from_settings(settings, router=ModelRouter(settings, providers={"mock": provider}), stt=FakeSTT(), tts=FakeTTS())))
    r = client.post("/api/trees", json={"goal": "anything"})
    assert r.status_code == 502 and "Try again" in r.json()["detail"]
