"""Verified numbers: which slides get computed, how the reply is parsed, and how the facts reach the author."""

from __future__ import annotations

import json

import pytest

from backend.authoring.author import author_prompt, author_slide, DESIGN_BRIEF, repair_slide, review_prompt, review_slide
from backend.authoring.compute import (
    MAX_FACTS,
    MAX_POINTS_PER_SERIES,
    MAX_SERIES,
    PROMPT_POINTS,
    Fact,
    Series,
    SlideFacts,
    compute_prompt,
    compute_slide_facts,
    facts_brief,
    facts_only,
    needs_compute,
    parse_facts,
)
from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.llm.providers import MockProvider
from backend.llm.providers.base import ProviderError
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, ModelResponse, TextPart


def _plan(*slides: dict) -> LecturePlan:
    return LecturePlan.model_validate({"title": "Queues in practice", "audience": "engineers", "slides": list(slides)})


def _slide(role: str = "worked_example", **kw) -> dict:
    return {"role": role, "headline": "A queue of 3 jobs drains in 6 s", "content": ["arrival rate 2/s"],
            "visual": "a diagram", "check_question": "q?", "check_answer": "a", **kw}


def _router(settings, *script):
    mock = MockProvider()
    mock.push(*script)
    return ModelRouter(settings, {"mock": mock}), mock


def _json_reply(payload: dict, prose: str = "Computing the numbers first.") -> str:
    return f"{prose}\n```json\n{json.dumps(payload)}\n```\nThat is all."


# needs_compute

@pytest.mark.parametrize(
    "role, content, visual, expected",
    [
        ("worked_example", [], "a diagram", True),
        ("derivation", [], "", True),
        ("practice", [], "", True),
        ("application", [], "a flow", True),
        ("comparison", [], "a table", True),
        ("concept", [], "a diagram", False),
        ("mechanism", ["the queue has no limit"], "a flowchart", False),
        ("concept", ["arrival rate 2/s"], "a flowchart", True),
        ("concept", [], "a plot of latency against load", True),
        ("misconception", [], "a histogram", True),
        ("concept", [], "the axes are labelled", True),
        ("summary", ["no numbers here"], "a diagram", False),
        ("title", ["10 users"], "a chart", False),
        ("intro", ["2 jobs"], "a plot", False),
        ("overview", [], "chart", False),
        ("objectives", ["3 outcomes"], "", False),
        ("prerequisites", ["1 concept"], "", False),
        ("section_intro", [], "graph", False),
    ],
)
def test_needs_compute_matrix(role, content, visual, expected):
    slide = PlannedSlide(role=role, headline="h", content=content, visual=visual)
    assert needs_compute(slide) is expected


def test_compute_prompt_carries_the_slide_and_the_instructions():
    plan = _plan(_slide(content=["rate 2/s"], visual="a plot of queue length"))
    text = compute_prompt(plan, 0)
    assert "Queues in practice" in text and "A queue of 3 jobs drains in 6 s" in text
    assert "rate 2/s" in text and "a plot of queue length" in text and "q?" in text
    assert "at least 24 points" in text and '"corrections"' in text


# parse_facts

def test_parse_reads_the_fenced_block_after_prose():
    payload = {"facts": [{"label": "drain time", "value": "6", "unit": "s"}], "series": [], "corrections": []}
    facts = parse_facts(_json_reply(payload))
    assert facts == SlideFacts(facts=[Fact(label="drain time", value="6", unit="s")])


def test_parse_takes_the_last_of_several_fenced_blocks():
    first = {"facts": [{"label": "a", "value": "1"}]}
    second = {"facts": [{"label": "a", "value": "2"}]}
    text = _json_reply(first) + "\nA corrected run:\n" + _json_reply(second)
    assert parse_facts(text).facts[0].value == "2"


def test_parse_accepts_a_bare_object_without_a_fence():
    facts = parse_facts('Result: {"facts":[{"label":"a","value":"3","unit":""}]} thanks')
    assert facts.facts[0].value == "3"


def test_parse_ignores_braces_inside_json_strings():
    facts = parse_facts('{"facts":[{"label":"set {a } b","value":"3"}]}')
    assert facts.facts[0].label == "set {a } b"


@pytest.mark.parametrize(
    "text",
    [
        "no json here at all",
        "```json\n{broken\n```",
        '{"facts": "nope"}',
        '{"facts": [{"label": "a"}]}',
        "[1, 2, 3]",
        '{"series": {"name": "s"}}',
        "",
    ],
)
def test_garbage_is_none(text):
    assert parse_facts(text) is None


def test_fenced_block_that_is_not_json_is_none_even_with_a_bare_object_before_it():
    assert parse_facts('{"facts":[{"label":"a","value":"1"}]}\n```json\n{oops\n```') is None


def test_non_finite_and_malformed_points_are_dropped():
    payload = (
        '{"series":[{"name":"s","x_label":"t","y_label":"v",'
        '"points":[[0,1],[NaN,2],[1,Infinity],[2,3],[1],[1,2,3],"x",[true,1],[3,-Infinity],[4,4]]}]}'
    )
    facts = parse_facts("```json\n" + payload + "\n```")
    assert facts.series[0].points == [(0.0, 1.0), (2.0, 3.0), (4.0, 4.0)]


def test_series_left_with_no_finite_points_is_dropped():
    facts = parse_facts('{"series":[{"name":"empty","points":[[NaN,1]]}],"facts":[{"label":"a","value":"1"}]}')
    assert facts.series == [] and facts.facts[0].value == "1"


def test_caps_points_series_and_facts():
    payload = {
        "facts": [{"label": f"f{i}", "value": str(i)} for i in range(MAX_FACTS + 6)],
        "series": [{"name": f"s{i}", "points": [[x, x * x] for x in range(MAX_POINTS_PER_SERIES + 50)]}
                   for i in range(MAX_SERIES + 2)],
    }
    facts = parse_facts(_json_reply(payload))
    assert len(facts.facts) == MAX_FACTS
    assert len(facts.series) == MAX_SERIES
    assert all(len(s.points) == MAX_POINTS_PER_SERIES for s in facts.series)


def test_numbers_where_labels_belong_are_kept_as_text():
    facts = parse_facts('{"facts":[{"label":"speed","value":0.25,"unit":null}],"corrections":[2]}')
    assert facts.facts[0].value == "0.25" and facts.facts[0].unit == "" and facts.corrections == ["2"]


# compute_slide_facts

@pytest.mark.anyio
async def test_compute_runs_one_code_call_and_parses_the_reply(settings):
    payload = {"facts": [{"label": "drain time", "value": "6", "unit": "s"}],
               "series": [{"name": "queue", "x_label": "t", "y_label": "n", "points": [[0, 3], [6, 0]]}],
               "corrections": ["the plan said 5 s"]}
    router, mock = _router(settings, reply(_json_reply(payload)))
    facts = await compute_slide_facts(router, _plan(_slide()), 0)

    assert len(mock.requests) == 1
    request = mock.requests[0]
    assert request.code_execution is True and request.model == "mock-teacher"
    assert "A queue of 3 jobs drains in 6 s" in request.messages[0].text
    assert facts.facts[0].value == "6" and facts.series[0].points == [(0.0, 3.0), (6.0, 0.0)]
    assert facts.corrections == ["the plan said 5 s"]


@pytest.mark.anyio
async def test_compute_joins_every_text_part_of_the_reply(settings):
    split = ModelResponse(message=CanonicalMessage(role="assistant", parts=[
        TextPart(text='Plan.\n```json\n{"facts":[{"label":"a",'),
        TextPart(text='"value":"5"}]}\n```'),
    ]))
    router, _ = _router(settings, split)
    facts = await compute_slide_facts(router, _plan(_slide()), 0)
    assert facts.facts[0].value == "5"


@pytest.mark.anyio
async def test_compute_failure_is_none_not_an_error(settings):
    def boom(req):
        raise ProviderError("quota exhausted")

    router, mock = _router(settings, boom)
    assert await compute_slide_facts(router, _plan(_slide()), 0) is None
    assert len(mock.requests) == 1


@pytest.mark.anyio
async def test_non_numeric_slide_makes_no_model_call(settings):
    router, mock = _router(settings)
    plan = _plan(_slide(role="intro", content=["welcome"], visual="a friendly picture"))
    assert await compute_slide_facts(router, plan, 0) is None
    assert mock.requests == []


@pytest.mark.anyio
async def test_router_passes_code_execution_through(settings):
    router, mock = _router(settings, reply("ok"), reply("ok"))
    message = [CanonicalMessage(role="user", parts=[TextPart(text="compute")])]
    await router.generate("author", message, code_execution=True)
    await router.generate("author", message)
    assert [r.code_execution for r in mock.requests] == [True, False]


# facts_brief

def test_facts_brief_lists_facts_and_downsamples_plot_data():
    series = Series(name="queue", x_label="t", y_label="n", points=[(float(i), 2.0 * i) for i in range(100)])
    brief = facts_brief(SlideFacts(facts=[Fact(label="drain time", value="6", unit="s")], series=[series]))
    lines = brief.splitlines()
    assert lines[0].startswith("VERIFIED NUMBERS") and "- drain time: 6 s" in lines
    plot = next(line for line in lines if line.startswith("PLOT DATA queue (x: t, y: n): "))
    points_part = plot.split("[", 1)[1]  # the axis label "(x: t, y: n)" is not a point
    assert points_part.count("(") == PROMPT_POINTS and "(0,0)" in plot and "(99,198)" in plot
    assert any("Map these points linearly" in line for line in lines)


def test_facts_brief_rounds_to_four_significant_figures():
    series = Series(name="s", points=[(0.123456789, 1234.5678)])
    plot = facts_brief(SlideFacts(series=[series])).splitlines()[1]
    assert "(0.1235,1235)" in plot


def test_facts_brief_keeps_short_series_whole_and_states_corrections():
    series = Series(name="s", points=[(0.0, 1.0), (1.0, 2.0)])
    brief = facts_brief(SlideFacts(series=[series], corrections=["the plan said 5 s"]))
    assert "(0,1), (1,2)" in brief and "Corrections to the plan: the plan said 5 s" in brief


def test_facts_brief_is_empty_when_there_is_nothing_to_say():
    assert facts_brief(SlideFacts()) == ""


# prompts that carry the facts

@pytest.fixture
def numeric_plan():
    return _plan(_slide())


@pytest.fixture
def facts():
    return SlideFacts(facts=[Fact(label="slope", value="3", unit="m/s")],
                      series=[Series(name="queue", points=[(0.0, 1.0), (1.0, 2.0)])])


def test_author_prompt_has_verified_numbers_only_when_given(numeric_plan, facts):
    assert "VERIFIED NUMBERS" not in author_prompt(numeric_plan, 0)
    with_facts = author_prompt(numeric_plan, 0, facts)
    assert "VERIFIED NUMBERS" in with_facts and "- slope: 3 m/s" in with_facts
    assert with_facts.index("VERIFIED NUMBERS") < with_facts.index(DESIGN_BRIEF)


def test_review_prompt_mentions_the_computed_values_but_not_the_plot(numeric_plan, facts):
    assert "computed by code" not in review_prompt(numeric_plan, 0)
    prompt = review_prompt(numeric_plan, 0, facts)
    assert "These numbers were computed by code: slope: 3 m/s." in prompt
    assert "contradicts them as a problem" in prompt and "PLOT DATA" not in prompt
    assert facts_only(facts) == "slope: 3 m/s"


@pytest.mark.anyio
async def test_author_repair_and_review_send_the_facts(settings, numeric_plan, facts):
    mock = MockProvider()
    mock.push(reply(json.dumps({"html": "<div>written</div>"})), reply(json.dumps({"html": "<div>fixed</div>"})),
              reply(json.dumps({"pass": True, "problems": [], "fix": ""})))
    router = ModelRouter(settings, {"mock": mock})

    assert await author_slide(router, numeric_plan, 0, facts) == "<div>written</div>"
    assert await repair_slide(router, numeric_plan, 0, "<div/>", ["overflow"], facts=facts) == "<div>fixed</div>"
    await review_slide(router, numeric_plan, 0, b"\x89PNG", facts=facts)

    author_req, repair_req, review_req = mock.requests
    for req in (author_req, repair_req):
        assert "VERIFIED NUMBERS" in req.messages[0].text
    assert "computed by code" in review_req.messages[0].text


# --- wired into the slide build ------------------------------------------------------


@pytest.mark.anyio
async def test_build_slide_computes_first_and_hands_the_numbers_to_author_and_review(settings):
    from backend.authoring.slide_build import _build_slide
    from tests.test_quality_redo import ScriptedRenderer

    payload = {"facts": [{"label": "Call price", "value": "4.615", "unit": "$"}],
               "series": [{"name": "C(S)", "x_label": "S", "y_label": "C", "points": [[i, i * i] for i in range(30)]}]}

    def model(req):
        if req.code_execution:
            return reply(_json_reply(payload))
        if req.model == "mock-vision":
            return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
        return reply(json.dumps({"html": "<div><h1>Call price $4.615</h1></div>"}))

    router, mock = _router(settings, *([model] * 4))
    built = await _build_slide(router, ScriptedRenderer(), _plan(_slide()), 0)
    compute, author, review = mock.requests
    assert compute.code_execution and not author.code_execution
    assert "VERIFIED NUMBERS" in author.messages[0].text and "Call price: 4.615 $" in author.messages[0].text
    assert "PLOT DATA C(S)" in author.messages[0].text
    assert "computed by code" in review.messages[0].text
    assert built.quality.computed and built.quality.clean_first_pass


@pytest.mark.anyio
async def test_build_slide_skips_computing_for_orientation_slides(settings):
    from backend.authoring.slide_build import _build_slide
    from tests.test_quality_redo import ScriptedRenderer

    def model(req):
        if req.model == "mock-vision":
            return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
        return reply(json.dumps({"html": "<div><h1>Welcome</h1></div>"}))

    router, mock = _router(settings, *([model] * 3))
    built = await _build_slide(router, ScriptedRenderer(), _plan(_slide(role="title", visual="a plot of 3 curves")), 0)
    assert not any(r.code_execution for r in mock.requests) and not built.quality.computed
