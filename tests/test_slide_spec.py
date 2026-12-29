"""The contract between the slide author and the slide engine: the models, what they forgive, what they complain about,
and that the engine draws every kind of figure without a defect."""

import io
import json
import re
import typing
from pathlib import Path

import pytest
from PIL import Image

from backend.authoring.author import author_prompt
from backend.authoring.plan import LectureOutline, LecturePlan, _ration, _tidy
from backend.authoring.render import ChromeRenderer, find_browser
from backend.authoring.slide_build import _fallback_spec, planned_spec, shaped, slide_page
from backend.authoring.spec import FIGURE_KINDS, FIGURES, SPEC_SCHEMA, SlideSpec, problems, words
from tests.test_authoring import PLAN

ROOT = Path(__file__).resolve().parents[1]
TYPES = (ROOT / "frontend" / "src" / "slides" / "types.ts").read_text(encoding="utf-8")
GALLERY = json.loads((ROOT / "tests" / "fixtures" / "slides.json").read_text(encoding="utf-8"))


def _plan(**changes) -> LecturePlan:
    return LecturePlan.model_validate(dict(PLAN, **changes))


# --- the two sides agree ---


@pytest.mark.parametrize("figure", FIGURES, ids=FIGURE_KINDS)
def test_figure_fields_match_the_engine(figure):
    kind = typing.get_args(figure.model_fields["type"].annotation)[0]
    block = re.search(r"export interface \w+Figure \{\n  type: \"" + kind + r"\";(.*?)\n\}", TYPES, re.S)
    assert block, f"the engine doesn't know {kind}"
    theirs = set(re.findall(r"^  (\w+)\??:", block.group(1), re.M))
    assert theirs == {f.alias or name for name, f in figure.model_fields.items()} - {"type"}


def test_the_built_engine_is_there():
    engine = ROOT / "backend" / "authoring" / "engine"
    assert (engine / "slides.js").stat().st_size > 100_000 and "s-host" in (engine / "slides.css").read_text(encoding="utf-8")


def test_schema_is_flat_and_leaves_out_what_the_plan_decides():
    text = json.dumps(SPEC_SCHEMA)
    assert "$ref" not in text and "$defs" not in text
    assert "kind" not in SPEC_SCHEMA["properties"] and "number" not in SPEC_SCHEMA["properties"]
    kinds = [f["properties"]["type"]["enum"][0] for f in SPEC_SCHEMA["properties"]["figure"]["anyOf"]]
    assert tuple(kinds) == FIGURE_KINDS


# --- what an author gets away with ---


def test_live_numbers_survive_and_html_does_not():
    spec = SlideSpec.model_validate({"headline": "Worth <<price(r)|$0>> <b>today</b>", "notes": "one note", "values": None})
    assert spec.headline == "Worth <<price(r)|$0>> today" and spec.notes == ["one note"] and spec.values == []


def test_unknown_colours_and_numbers_as_labels_are_fine():
    spec = SlideSpec.model_validate({"headline": "h", "figure": {"type": "bars", "bars": [
        {"label": 2024, "value": "x*2", "tone": "Orange"}, {"label": "b", "value": 3, "tone": "sparkly"}]}})
    data = spec.to_json()
    assert data["figure"]["bars"] == [{"label": "2024", "value": "x*2", "tone": "amber"}, {"label": "b", "value": 3}]


def test_an_unknown_figure_is_refused():
    with pytest.raises(ValueError):
        SlideSpec.model_validate({"headline": "h", "figure": {"type": "hologram"}})


# --- what it has to fix ---


def test_words_counts_what_is_read():
    assert words("Worth <<price(r)|$0>> at $r = 5$, today") == 5


def test_wordy_and_broken_slides_are_reported():
    long = " ".join(["word"] * 40)
    spec = SlideSpec.model_validate({"headline": long, "notes": ["a", "b", "c", "d"], "ask": "", "figure": {
        "type": "flow", "nodes": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}], "edges": [{"from": "a", "to": "z"}]}})
    found = " ".join(problems(spec))
    assert "headline is 40 words" in found and "4 notes" in found and "don't exist: z" in found
    assert problems(SlideSpec(headline="Only a headline")) == ["the slide has nothing but a headline: add a figure"]
    assert not any(problems(SlideSpec.model_validate(s)) for s in GALLERY)


# --- what the plan decides ---


def test_openers_and_the_road_map_need_no_model():
    slides = [dict(s) for s in PLAN["slides"]]
    slides[4].update(role="section_intro", check_question="What breaks first?")
    slides[1].update(role="overview")
    plan = _plan(slides=slides)
    opener, road = planned_spec(plan, 4), planned_spec(plan, 1)
    assert opener.kind == "section" and opener.number == 2 and opener.headline == plan.chapters[1].title
    assert opener.ask == "What breaks first?"
    assert road.figure.type == "route" and [s.title for s in road.figure.stops] == [c.title for c in plan.chapters]
    assert planned_spec(plan, 5) is None


def test_the_lectures_levers_stay_movable_on_every_slide():
    plan = _plan(example={"story": "A bond.", "values": [{"id": "r", "value": 5, "min": 1, "max": 10, "step": 1}, {"id": "n", "value": 3}],
                          "formulas": ["price(r) = 100/(1+r/100)^n"]})
    spec = shaped(SlideSpec.model_validate({"headline": "h", "values": [{"id": "r", "value": 7}, {"id": "n", "value": 3}]}), plan, plan.slides[5])
    assert (spec.values[0].min, spec.values[0].max, spec.values[0].step) == (1, 10, 1) and spec.values[1].min is None
    prompt = author_prompt(plan, 5)
    assert "price(r) = 100/(1+r/100)^n" in prompt and "`r`" in prompt


def test_a_lecture_gets_one_two_sided_slide_and_few_lists():
    outline = LectureOutline.model_validate(dict(PLAN, slides=[
        {"chapter": 1, "role": role, "headline": "h", "figure": figure}
        for role, figure in [("title", "plot"), ("intro", "versus"), ("concept", "versus"), ("concept", "points"), ("summary", "points")]]))
    _ration(outline)
    assert [s.figure for s in outline.slides] == ["plot", "versus", "", "", "points"]


def test_the_first_chapter_is_not_introduced_twice():
    outline = LectureOutline.model_validate(dict(PLAN, slides=[
        {"chapter": c, "role": role, "headline": "h"} for c, role in [(1, "title"), (1, "section_intro"), (1, "concept"), (2, "section_intro")]]))
    _tidy(outline)
    assert [(s.chapter, s.role) for s in outline.slides] == [(1, "title"), (1, "concept"), (2, "section_intro")]


# --- the engine itself ---


@pytest.mark.anyio
@pytest.mark.skipif(find_browser() is None, reason="no Chrome / Edge installed")
async def test_every_figure_draws_without_a_defect():
    plan = _plan()
    async with ChromeRenderer() as renderer:
        for data in GALLERY:
            drawn = await renderer.render(slide_page(plan, 0, SlideSpec.model_validate(data)))
            assert drawn.issues == [], f"{data['headline']}: {drawn.issues}"
            assert drawn.anchors and "s-host" in drawn.html and data["headline"].split()[0] in drawn.text


@pytest.mark.anyio
@pytest.mark.skipif(find_browser() is None, reason="no Chrome / Edge installed")
async def test_a_wide_formula_fills_its_slide():
    """The photograph never had the fault (`relaid` in figures/written.ts is for slides redrawn in a running page, where
    Chrome reports a formula's old width right after its size changes), so this holds the size it should have in both."""
    parts = [{"tex": r"\text{Attention}(Q,K,V) = "}, {"tex": r"\underbrace{\text{softmax}\left(\frac{QK^T}{\sqrt{d_k}}\right)}_{\text{who to watch}} V", "note": "gathered meaning"}]
    async with ChromeRenderer() as renderer:
        drawn = await renderer.render(slide_page(_plan(), 0, SlideSpec.model_validate({"headline": "One formula", "figure": {"type": "equation", "parts": parts}})))
    picture = Image.open(io.BytesIO(drawn.png)).convert("L")
    k = picture.width / 1600
    left, _, right, _ = picture.crop((0, int(160 * k), picture.width, int(400 * k))).point(lambda v: 255 * (v < 140)).getbbox()
    assert left < 200 * k and right > 1400 * k


@pytest.mark.anyio
@pytest.mark.skipif(find_browser() is None, reason="no Chrome / Edge installed")
async def test_the_engine_says_what_it_cannot_draw():
    plan = _plan()
    broken = SlideSpec.model_validate({"headline": "h", "figure": {"type": "plot", "x": {"min": 0, "max": 5}, "y": {}, "curves": [{"f": "price(x)"}]}})
    async with ChromeRenderer() as renderer:
        drawn = await renderer.render(slide_page(plan, 0, broken))
    assert any("price(...)" in issue and "not defined" in issue for issue in drawn.issues)
    assert drawn.png


def test_acronyms_keep_their_capitals():
    plan = _plan()
    plan.chapters[0].key_concepts = ["KV cache", "US Treasury"]
    slide = next(s for s in plan.slides if s.role == "concept")
    spec = shaped(SlideSpec(headline="The kv cache saves us work"), plan, slide)
    assert spec.headline == "The KV cache saves us work"


def test_a_calculation_shows_symbols_or_numbers_not_variable_names():
    def slide(tex: str) -> SlideSpec:
        return SlideSpec.model_validate({
            "headline": "Decode takes most of the time", "values": [{"id": "gen_len", "value": 100}, {"id": "n", "value": 5}],
            "figure": {"type": "steps", "steps": [{"say": "Count the tokens", "tex": tex}, {"say": "Add them", "out": "600"}]}})

    assert "gen_len" in " ".join(problems(slide("500 + gen_len")))
    assert problems(slide("500 + <<gen_len>>")) == [] and problems(slide("n + 500")) == []


def test_a_title_that_cannot_be_authored_is_still_a_title():
    plan = _plan()
    title = next(i for i, slide in enumerate(plan.slides) if slide.role == "title")
    spec = _fallback_spec(plan, title)
    assert spec.kind == "title" and spec.figure is None and spec.lede
