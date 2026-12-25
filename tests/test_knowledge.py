"""The knowledge map: one concept under many names, connections between topics, and who gets told."""

import json

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.authoring.plan_prompts import request_with_student
from backend.curriculum.progress import record_concept_evidence, record_misconception, resolve_misconception, sync_chapter_concepts
from backend.knowledge.graph import StoredLink, build_map, elsewhere, places_of, record
from backend.knowledge.linker import find_links
from backend.knowledge.names import keys, same_concept
from backend.knowledge.service import link_pending, read_map
from backend.knowledge.store import KnowledgeStore
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state.models import ProjectState, SyllabusNode
from evals.concept_links import PAIRS, score
from tests.fakes import FakeSTT, FakeTTS


def _topic(pid: str, title: str, *chapters: list[str], scores: dict[str, float] | None = None) -> ProjectState:
    nodes = [SyllabusNode(chapter_id=f"ch_{i}", title=f"Part {i}", slide_range=(i * 3 - 3, i * 3 - 1), key_concepts=names)
             for i, names in enumerate(chapters, 1)]
    project = ProjectState(project_id=pid, title=title, total_slides=3 * len(nodes), syllabus=nodes)
    for node in nodes:
        sync_chapter_concepts(node)
        for name, value in (scores or {}).items():
            if name in node.key_concepts:
                record_concept_evidence(project, node.chapter_id, name, value)
    return project


TRANSFORMERS = _topic("t", "Transformers", ["Softmax", "Dot product"], ["KV cache", "Causal mask"], scores={"Softmax": 0.95, "Causal mask": 0.1})
ACROSS = (1, 8, "like", "both bend one way")  # the new topic's first concept and the other topic's last
OPTIMIZATION = _topic("o", "Convex optimization", ["Convex function", "Log-sum-exp"], ["Softmax function", "Gradient descent"])


# --- names ---


def test_the_matcher_keeps_its_score():
    tune, held_out = score(same_concept, PAIRS["tune"]), score(same_concept, PAIRS["held_out"])
    assert tune["precision"] == held_out["precision"] == 1.0  # never two ideas on one spot
    assert tune["recall"] >= 0.8 and held_out["recall"] >= 0.9


def test_names_that_match_share_a_key():
    for part in (PAIRS["tune"], PAIRS["held_out"]):
        for a, b, _ in part:
            assert not same_concept(a, b) or keys(a) & keys(b), (a, b)


# --- the map ---


def test_one_concept_in_two_topics_is_one_spot():
    m = build_map([TRANSFORMERS, OPTIMIZATION])
    softmax = next(c for c in m.concepts if c.name == "Softmax")
    assert {p.project_id for p in softmax.places} == {"t", "o"} and softmax.tier == "solid"
    assert len(m.concepts) == 7 and [t.title for t in m.topics] == ["Transformers", "Convex optimization"]
    assert next(c for c in m.concepts if c.name == "Causal mask").tier == "shaky"
    assert next(c for c in m.concepts if c.name == "Gradient descent").tier == "new"


def test_stored_connections_are_drawn_and_dead_ones_are_not():
    links = [StoredLink(a_project="o", a_name="Log-sum-exp", b_project="t", b_name="Softmax", kind="builds_on", why="softmax is its gradient"),
             StoredLink(a_project="o", a_name="Gone", b_project="t", b_name="Softmax", kind="like", why="x"),
             StoredLink(a_project="o", a_name="Convex function", b_project="t", b_name="Dot product", kind="same")]
    m = build_map([TRANSFORMERS, OPTIMIZATION], links)
    assert [(link.kind, link.why) for link in m.links] == [("builds_on", "softmax is its gradient")]
    assert len(m.concepts) == 6  # "same" merged two


def test_open_misconceptions_show_on_the_concept():
    topic = _topic("x", "X", ["Causal mask"])
    record_misconception(topic, "ch_1", "causal masking", "the mask hides past words")
    old = record_misconception(topic, "ch_1", "causal mask", "it is applied at inference only")
    resolve_misconception(topic, old["misconception_id"])
    assert build_map([topic]).concepts[0].past == ["it is applied at inference only"]
    assert build_map([topic]).concepts[0].mistakes == ["the mask hides past words"]


# --- who gets told ---


def test_the_tutor_hears_about_this_chapter_only():
    link = StoredLink(a_project="o", a_name="Log-sum-exp", b_project="t", b_name="Causal mask", kind="like", why="made up")
    m = build_map([TRANSFORMERS, OPTIMIZATION], [link])
    assert elsewhere("o", "ch_2", m) == ['Softmax: also in "Transformers" (solid)']
    assert elsewhere("o", "ch_1", m) == ['Log-sum-exp is like Causal mask from "Transformers" (shaky): made up']
    assert elsewhere("t", "ch_2", m) == ['Causal mask is like Log-sum-exp from "Convex optimization" (taught, not tested yet): made up']


def test_the_next_lecture_builds_on_the_record():
    text = record(build_map([TRANSFORMERS, OPTIMIZATION]))
    assert text == "Solid from other topics: Softmax. Still shaky: Causal mask."
    assert text in request_with_student("Teach me logistic regression", "", text)
    assert request_with_student("Teach me logistic regression", "") == "Teach me logistic regression"


# --- finding connections ---


@pytest.fixture
def svc(settings):
    mock = MockProvider()
    services = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    for topic in (TRANSFORMERS, OPTIMIZATION):
        services.state.create_project(topic.project_id, title=topic.title)
        services.state.save_project(topic)
    return services, mock


def _found(*links) -> object:
    """What the model puts forward: (first, then, kind, why), numbering the new topic's concepts and then the others'."""
    return reply(json.dumps({"links": [dict(zip(("first", "then", "kind", "why"), link)) for link in links]}))


def _judged(*verdicts) -> list:
    """The check's two looks: as asked, then with A and B swapped and the list backwards."""
    swapped = [{"a_first": "b_first", "b_first": "a_first"}.get(v, v) for v in reversed(verdicts)]
    return [reply(json.dumps({"verdicts": [{"number": i, "reason": "", "verdict": v} for i, v in enumerate(look, 1)]})) for look in (verdicts, swapped)]


@pytest.mark.anyio
async def test_nonsense_from_the_linker_is_dropped(settings):
    mock, names = MockProvider(), [p.name for p in [*places_of(OPTIMIZATION), *places_of(TRANSFORMERS)]]
    at = lambda name: names.index(name) + 1  # noqa: E731
    lse, softmax, first = at("Log-sum-exp"), at("Softmax"), 1
    mock.push(_found((lse, softmax, "needs", "softmax is its gradient"), (99, 1, "like", "x"), (first, 2, "like", "both in one topic"),
                     (lse, softmax, "like", "said twice"), (first, softmax, "like", "")), *_judged("a_first"))
    links = await find_links(ModelRouter(settings, {"mock": mock}), OPTIMIZATION, [TRANSFORMERS])
    assert len(links) == 1  # out of range, inside one topic, repeated and without a reason are all gone
    assert mock.requests[1].messages[0].parts[0].text.count("A = ") == 1  # and only the rest was checked


@pytest.mark.anyio
@pytest.mark.parametrize("verdict, kept", [
    ("a_first", ("Log-sum-exp", "Softmax", "builds_on")), ("b_first", ("Softmax", "Log-sum-exp", "builds_on")),
    ("alike", ("Softmax", "Log-sum-exp", "like")), ("loose", None), ("false", None),
])
async def test_the_check_settles_which_rests_on_which(settings, verdict, kept):
    mock, names = MockProvider(), [p.name for p in [*places_of(OPTIMIZATION), *places_of(TRANSFORMERS)]]
    mock.push(_found((names.index("Log-sum-exp") + 1, names.index("Softmax") + 1, "like", "softmax is its gradient")), *_judged(verdict))
    links = await find_links(ModelRouter(settings, {"mock": mock}), OPTIMIZATION, [TRANSFORMERS])  # A is Softmax, B is Log-sum-exp
    assert [(x.a_name, x.b_name, x.kind) for x in links] == ([kept] if kept else [])


@pytest.mark.anyio
async def test_an_answer_that_changes_with_the_order_is_a_guess(settings):
    mock, names = MockProvider(), [p.name for p in [*places_of(OPTIMIZATION), *places_of(TRANSFORMERS)]]
    mock.push(_found((names.index("Log-sum-exp") + 1, names.index("Softmax") + 1, "like", "softmax is its gradient")), _judged("a_first")[0], _judged("a_first")[0])
    assert await find_links(ModelRouter(settings, {"mock": mock}), OPTIMIZATION, [TRANSFORMERS]) == []


@pytest.mark.anyio
async def test_each_topic_is_looked_at_once_until_it_changes(svc):
    services, mock = svc
    mock.push(_found(ACROSS), *_judged("alike"), _found())
    await link_pending(services, "local")
    await link_pending(services, "local")
    assert len(mock.requests) == 4 and len(read_map(services, "local").links) == 1
    services.state.update_project("local", "o", lambda p: p.syllabus[0].key_concepts.append("Subgradient"))
    assert [p.project_id for p in services.knowledge.pending("local", services.state.list_projects("local"))] == ["o"]


@pytest.mark.anyio
async def test_a_failed_look_is_tried_again(svc):
    services, mock = svc
    mock.push(reply("not json"), reply("still not"))
    await link_pending(services, "local")
    assert len(services.knowledge.pending("local", services.state.list_projects("local"))) == 2


def test_api_reads_refreshes_and_forgets(svc):
    services, mock = svc
    mock.push(_found(ACROSS), *_judged("alike"), _found())
    with TestClient(create_app(services=services)) as client:
        before = client.get("/api/knowledge").json()
        assert before["pending"] == 2 and before["map"]["links"] == []
        after = client.post("/api/knowledge/refresh").json()
        assert after["pending"] == 0 and after["map"]["links"][0]["why"] == "both bend one way"
        assert client.delete("/api/projects/o").status_code in (200, 204)
        assert KnowledgeStore(services.engine).links("local") == []
        assert client.get("/api/knowledge").json()["pending"] == 0  # one topic has nothing to connect to
