"""Deck authoring: lecture plan -> per-slide HTML -> render + audit -> review -> repair -> project.

The model is scripted (MockProvider, dispatching on which role was called) and
the renderer is a fake, so these run offline. ``test_real_browser_render``
uses a real Chrome / Edge when one is installed and is skipped otherwise.
"""

from __future__ import annotations

import asyncio
import io
import json
import re
from contextlib import asynccontextmanager

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.api.app import create_app
from backend.authoring.design import page_html, sanitize_fragment
from backend.authoring.pipeline import (
    BuiltSlide, brief_from_plan, build_deck, chapters_from_plan, footer_title, teaching_notes,
)
from backend.authoring.plan import LENGTHS, LectureOutline, LecturePlan, OutlineSlide, fit_length
from backend.authoring.plan_prompts import PACING_AND_DEPTH, PLAN_SYSTEM, chapter_prompt, outline_prompt
from backend.authoring.render import Anchor, ChromeRenderer, RenderResult, find_browser, parse_audit
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart
from backend.services import Services
from tests.fakes import FakeSTT, FakeTTS, drawn_text, slide_json

ROLES = ["title", "why", "prerequisites", "objectives", "concept", "worked_example", "misconception", "synthesis"]

PLAN = {
    "title": "Caching for system design: when a cache helps, and how it fails",
    "short_title": "Caching in system design",
    "audience": "Engineers who know HTTP and databases",
    "big_idea": "A cache trades freshness for latency, and only pays off above a hit-rate threshold",
    "why": "Without a cache the database melts at peak; with a careless one, users see stale prices.",
    "hook": "Black Friday, 09:00: the product page cache expires and 40k requests hit Postgres at once.",
    "prerequisites": [
        {"concept": "Latency vs throughput", "why_needed": "the break-even argument", "refresher": "time per request vs requests per second",
         "check_question": "Can a system have high throughput and high latency?"},
    ],
    "objectives": ["Compute the hit rate a cache needs to pay off", "Choose an invalidation strategy for a workload"],
    "chapters": [
        {"title": "Why caches pay off", "why": "the economics", "objectives": ["compute break-even"],
         "prerequisites": ["latency"], "misconceptions": ["any cache makes things faster"], "key_concepts": ["hit rate"]},
        {"title": "How caches fail", "why": "the failure modes", "objectives": ["diagnose a stampede"],
         "prerequisites": ["TTL"], "misconceptions": ["TTL guarantees freshness"], "key_concepts": ["stampede"]},
    ],
    "slides": [
        {"chapter": 1 if i < 4 else 2, "role": role, "headline": f"Claim {i + 1}: caches matter", "key_message": f"key {i + 1}",
         "content": ["$h > L_{hit}/L_{miss}$"], "visual": "a plot", "talk_track": ["say this"],
         "check_question": f"q{i + 1}?", "check_answer": f"a{i + 1}", "misconception": "m", "recap_after": i in (3, 7)}
        for i, role in enumerate(ROLES)
    ],
}


def _png(color=(250, 250, 250)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (16, 9), color).save(buf, format="PNG")
    return buf.getvalue()


def _current_slide(text: str) -> int:
    match = re.search(r"^>> (\d+)\.", text, re.M)
    return int(match.group(1)) if match else 0


def model(req):
    """One scripted answer per call, chosen by which model (role) was asked."""
    text = " ".join(m.text for m in req.messages)
    if req.model == "mock-grader":  # plan: the outline, then each chapter's slides
        chapter = re.search(r"You are writing chapter (\d+)", text)
        if chapter is None:
            skeleton = [{k: s[k] for k in ("chapter", "role", "headline", "recap_after")} for s in PLAN["slides"]]
            return reply(json.dumps(dict(PLAN, slides=skeleton)))
        n = int(chapter.group(1))
        return reply(json.dumps({"slides": [s for s in PLAN["slides"] if s["chapter"] == n]}))
    if req.model == "mock-vision":  # review
        return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
    n = _current_slide(text)
    has_image = any(isinstance(p, ImagePart) for m in req.messages for p in m.parts)
    if has_image:  # repair
        return reply(slide_json(f"Slide {n} repaired"))
    bad = " BAD" if n == 3 else ""
    return reply(slide_json(f"Slide {n}{bad}"))


class FakeRenderer:
    def __init__(self) -> None:
        self.pages: list[str] = []

    async def render(self, page: str) -> RenderResult:
        self.pages.append(page)
        issues = ["text runs past the right edge"] if "BAD" in drawn_text(page) else []
        return RenderResult(_png(), text=re.sub(r"<[^>]+>", " ", drawn_text(page)), issues=issues, coverage=0.8,
                            anchors=[Anchor("claim", (100, 50, 900, 120))])


@pytest.fixture
def mock():
    m = MockProvider()
    m.push(*([model] * 64))
    return m


@pytest.mark.anyio
async def test_build_deck_plans_writes_checks_and_repairs(settings, mock):
    renderer, stages = FakeRenderer(), []
    deck = await build_deck(ModelRouter(settings, {"mock": mock}), renderer, prompt="caching", depth="implementation",
                            length="short", progress=lambda p: stages.append((p.stage, p.done)))

    plan_req = mock.requests[0]
    assert plan_req.model == "mock-grader" and plan_req.response_schema
    plan_text = plan_req.messages[0].text
    for asked in ("WHY", "assumed knowledge", "objectives", "misconception"):
        assert asked.lower() in plan_text.lower()
    assert len(deck.slides) == 8 and [s.index for s in deck.slides] == list(range(8))
    chapter_reqs = [r for r in mock.requests if "You are writing chapter" in r.messages[0].text]
    assert len(chapter_reqs) == 2 and all(r.model == "mock-grader" for r in chapter_reqs)  # one per chapter
    assert ">> 5." in chapter_reqs[1].messages[0].text or ">> 5." in chapter_reqs[0].messages[0].text
    assert deck.plan.slides[5].check_question == "q6?" and deck.plan.slides[3].recap_after
    authored = [r for r in mock.requests if r.model == "mock-teacher" and not r.code_execution]
    assert len(authored) == 9  # 8 slides + 1 repair (the author role falls back to the teacher's model)
    computed = [r for r in mock.requests if r.code_execution]  # numeric slides: numbers computed by code first
    assert len(computed) == 5 and all(r.model == "mock-teacher" and r.response_schema is None for r in computed)
    assert {r.model for r in mock.requests} == {"mock-grader", "mock-teacher", "mock-vision"}

    repaired = deck.slides[2]
    assert repaired.repaired and "repaired" in repaired.html and repaired.problems == ["text runs past the right edge"]
    assert not any(s.repaired for i, s in enumerate(deck.slides) if i != 2)
    assert repaired.spec["headline"] == "Slide 3 repaired" and all(s.spec for s in deck.slides)
    assert stages[0] == ("planning", 0) and stages[-1] == ("writing", 8)
    assert "Caching in system design" in renderer.pages[0] and "1 / 8" in renderer.pages[0]


@pytest.mark.anyio
async def test_repair_that_makes_layout_worse_is_discarded(settings):
    class Worse(FakeRenderer):
        async def render(self, page):
            result = await super().render(page)
            if "repaired" in drawn_text(page):
                result.issues = ["a", "b"]
            return result

    mock = MockProvider()
    mock.push(*([model] * 64))
    deck = await build_deck(ModelRouter(settings, {"mock": mock}), Worse(), prompt="caching", length="short")
    assert not deck.slides[2].repaired and "BAD" in deck.slides[2].html


def test_plan_derived_brief_chapters_and_teaching_notes():
    plan = LecturePlan.model_validate(PLAN)
    brief = brief_from_plan(plan)
    assert brief.prerequisites[0].check_question.startswith("Can a system") and len(brief.objectives) == 2

    chapters = chapters_from_plan(plan, "math")
    assert [c.slide_range for c in chapters] == [(0, 3), (4, 7)]
    assert chapters[1].misconceptions == ["TTL guarantees freshness"] and chapters[0].depth == "math"
    assert chapters[0].why == "the economics" and chapters[0].concepts

    notes = teaching_notes(plan, BuiltSlide(5, "<div/>", b"", "", anchors=[Anchor("claim", (1, 2, 3, 4))]))
    assert "Role: worked example." in notes and "q6?" in notes and "a6" in notes and "[1,2,3,4]" in notes


def test_chapter_prompt_shows_the_whole_outline_and_marks_its_slides():
    from backend.authoring.plan import LectureOutline

    outline = LectureOutline.model_validate(dict(PLAN, slides=[
        {k: sl[k] for k in ("chapter", "role", "headline", "recap_after")} for sl in PLAN["slides"]]))
    text = chapter_prompt(outline, 2, "caching", "", "math", "medium")
    assert "CHAPTER 2: How caches fail" in text and "exactly 4 slides" in text
    assert ">> 5. [ch 2, concept, figure: you choose" in text and "   1. [ch 1, title, " in text and "TTL guarantees freshness" in text


@pytest.mark.anyio
async def test_short_chapter_answer_keeps_the_outline_line(settings):
    def thin(req):
        text = " ".join(m.text for m in req.messages)
        if "You are writing chapter 2" in text:
            return reply(json.dumps({"slides": [PLAN["slides"][4]]}))  # 1 of 4 slides written
        return model(req)

    mock = MockProvider()
    mock.push(*([thin] * 4))  # outline, 2 chapters, and one retry of the short chapter
    from backend.authoring.plan import plan_lecture

    plan = await plan_lecture(ModelRouter(settings, {"mock": mock}), prompt="caching", notes="", depth="math", length="short")
    assert len(plan.slides) == 8 and plan.slides[4].check_question == "q5?"
    assert plan.slides[6].headline == "Claim 7: caches matter" and plan.slides[6].content == []
    assert sum("You are writing chapter 2" in r.messages[0].text for r in mock.requests) == 2


def test_footer_title_cuts_on_a_word():
    plan = LecturePlan.model_validate(dict(PLAN, short_title=""))
    title = footer_title(plan)
    assert len(title) <= 49 and title.endswith("…") and not title[:-1].endswith(" ")
    assert footer_title(LecturePlan.model_validate(PLAN)) == "Caching in system design"


def test_length_presets_shape_the_plan_and_cap_it():
    short, long = outline_prompt("caching", "", "math", "short"), outline_prompt("caching", "", "math", "long")
    assert "5-10 slides" in short and "20-30 slides" in long
    assert "history" in long and "case study" in long and "history" not in short
    assert "Never invent statistics" in short and "recap_after" in short
    too_long = LecturePlan.model_validate(dict(PLAN, slides=[dict(PLAN["slides"][4], headline=f"h{i}") for i in range(14)]))
    fitted = fit_length(too_long, "short")
    assert len(fitted.slides) == LENGTHS["short"].max_slides and fitted.slides[-1].headline == "h13"


def test_sanitize_fragment_strips_active_and_remote_content():
    raw = """```html
<html><head><style>x</style></head><body>
<div onclick="steal()" style="background:url(https://evil.test/a.png)">
<img src="https://evil.test/p.png"><script>alert(1)</script><iframe src="x"></iframe>
<a href="https://evil.test">link</a><svg viewBox="0 0 10 10"><text>ok</text></svg>
</div></body></html>
```"""
    clean = sanitize_fragment(raw)
    for banned in ("<script", "onclick", "evil.test", "<iframe", "<html", "```"):
        assert banned not in clean
    assert "<svg" in clean and "ok" in clean


def test_page_html_wraps_with_footer():
    page = page_html("<div>x</div>", deck_title="Deck", chapter="Ch", index=2, total=9)
    assert "3 / 9" in page and "Deck" in page and "<div>x</div>" in page and "1600" in page


def test_parse_audit():
    issues, coverage, anchors, text, html = parse_audit(json.dumps(
        {"issues": ["small text"], "coverage": 0.5, "anchors": [{"label": "h", "box": [1, 2, 3, 4]}], "text": "Hi"}))
    assert html == ""
    assert issues == ["small text"] and coverage == 0.5 and anchors[0].box == (1, 2, 3, 4) and text == "Hi"


# --- API ----------------------------------------------------------------------


def _client(settings, mock, renderer_factory):
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(),
                                 tts=FakeTTS(), renderer_factory=renderer_factory)
    return svc, TestClient(create_app(svc))


def _fake_factory():
    @asynccontextmanager
    async def factory():
        yield FakeRenderer()
    return factory


def test_generate_endpoint_runs_in_background_and_builds_a_course(settings, mock):
    svc, client = _client(settings, mock, _fake_factory())
    with client:
        r = client.post("/api/projects/generate", json={"prompt": "caching", "depth": "implementation", "length": "short"})
        assert r.status_code == 202, r.text
        gid = r.json()["generation_id"]
        client.portal.call(svc.generations.wait_all)  # run the background task to completion
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "done", status
        pid = status["project_id"]

        detail = client.get(f"/api/projects/{pid}").json()
        assert detail["title"].startswith("Caching for system design") and detail["total_slides"] == 8
        assert detail["brief"]["why"].startswith("Without a cache") and detail["brief"]["prerequisites"][0]["refresher"]
        assert [c["slide_range"] for c in detail["syllabus"]] == [[0, 3], [4, 7]]
        assert detail["syllabus"][1]["misconceptions"] == ["TTL guarantees freshness"]
        assert client.get(f"/api/projects/{pid}/slides/0.png").status_code == 200
        assert svc.slides.get("local", pid, 5).teaching_notes.startswith("Role: worked example.")

        assert client.delete(f"/api/projects/{pid}").status_code in (200, 204)
        assert client.get("/api/generations/nope").status_code == 404


def test_generate_failure_is_reported_through_status(settings):
    mock = MockProvider()
    mock.push(reply("not json"), reply("still not json"))
    svc, client = _client(settings, mock, _fake_factory())
    with client:
        gid = client.post("/api/projects/generate", json={"prompt": "caching"}).json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        status = client.get(f"/api/generations/{gid}").json()
        assert status["stage"] == "failed" and "unusable lecture plan" in status["error"]
        assert client.get("/api/projects").json() == []


def test_generate_validates_input_and_configuration(settings, mock):
    _, client = _client(settings, mock, _fake_factory())
    with client:
        assert client.post("/api/projects/generate", json={"prompt": " "}).status_code == 422
        assert client.post("/api/projects/generate", json={"prompt": "x", "length": "huge"}).status_code == 422
    no_key = settings.model_copy(update={"llm_provider": "gemini", "gemini_api_key": None})
    _, client = _client(no_key, mock, _fake_factory())
    with client:
        r = client.post("/api/projects/generate", json={"prompt": "x"})
        assert r.status_code == 503 and "GEMINI_API_KEY" in r.json()["detail"]
    no_browser = settings.model_copy(update={"slide_browser": "/nonexistent/chrome"})
    _, client = _client(no_browser, mock, None)
    with client:
        r = client.post("/api/projects/generate", json={"prompt": "x"})
        assert r.status_code == 503 and "Chrome or Edge" in r.json()["detail"]


# --- real browser -------------------------------------------------------------


@pytest.mark.skipif(find_browser() is None, reason="no Chrome / Edge installed")
def test_real_browser_render_audits_layout():
    fragment = """
<div style="width:1600px;height:856px;padding:60px;box-sizing:border-box">
  <h1 data-anchor="headline">A cache pays off only above the break-even hit rate</h1>
  <p style="font-size:12px">tiny text</p>
  <p style="position:absolute;left:1700px;top:100px;font-size:24px">off the canvas</p>
</div>"""

    async def go():
        async with ChromeRenderer() as r:
            return await r.render(page_html(fragment, deck_title="Deck", chapter="Ch", index=0, total=1))

    result = asyncio.run(go())
    assert result.png.startswith(b"\x89PNG")
    assert Image.open(io.BytesIO(result.png)).size == (3200, 1800)
    joined = " ".join(result.issues).lower()
    assert "small" in joined and ("outside" in joined or "edge" in joined or "off" in joined)
    assert result.anchors and result.anchors[0].label == "headline"
    assert "break-even" in result.text


# --- resilience & exports -----------------------------------------------------


@pytest.mark.anyio
async def test_chapter_expand_failure_degrades_to_outline_instead_of_aborting(settings):
    from backend.authoring.plan import plan_lecture

    mock = MockProvider()

    def handler(req):
        text = " ".join(m.text for m in req.messages)
        ch = re.search(r"You are writing chapter (\d+)", text)
        if ch is None:
            skeleton = [{k: s[k] for k in ("chapter", "role", "headline", "recap_after")} for s in PLAN["slides"]]
            return reply(json.dumps(dict(PLAN, slides=skeleton)))
        n = int(ch.group(1))
        if n == 2:
            return reply("not valid json")
        return reply(json.dumps({"slides": [s for s in PLAN["slides"] if s["chapter"] == n]}))

    mock.push(*([handler] * 16))
    plan = await plan_lecture(ModelRouter(settings, {"mock": mock}), prompt="caching", notes="", depth="intuition", length="short")
    assert len(plan.slides) == 8
    assert plan.slides[0].key_message == "key 1"
    assert plan.slides[5].headline.startswith("Claim 6") and plan.slides[5].key_message == ""


@pytest.mark.anyio
async def test_slide_author_failure_retries_and_falls_back_cleanly(settings):
    mock = MockProvider()

    def handler(req):
        text = " ".join(m.text for m in req.messages)
        if req.model == "mock-grader":
            ch = re.search(r"You are writing chapter (\d+)", text)
            if ch is None:
                skeleton = [{k: s[k] for k in ("chapter", "role", "headline", "recap_after")} for s in PLAN["slides"]]
                return reply(json.dumps(dict(PLAN, slides=skeleton)))
            n = int(ch.group(1))
            return reply(json.dumps({"slides": [s for s in PLAN["slides"] if s["chapter"] == n]}))
        if req.model == "mock-vision":
            return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
        if _current_slide(text) == 2:
            return reply("broken json not matching schema")
        return reply(slide_json("OK"))

    mock.push(*([handler] * 48))
    deck = await build_deck(
        ModelRouter(settings, {"mock": mock}),
        FakeRenderer(),
        prompt="caching",
        depth="intuition",
        length="short",
    )
    assert len(deck.slides) == 8
    assert "Claim 2: caches matter" in deck.slides[1].html
    assert any("author failed" in p for p in deck.slides[1].problems)


def test_extract_slide_svg_picks_largest_adds_xmlns_and_tokens():
    from backend.authoring.design import COLORS
    from backend.authoring.export import extract_slide_svg

    assert extract_slide_svg("<div><h1>No graphic here</h1></div>") is None
    frag = (
        '<div><svg width="20" height="20"><circle cx="10" cy="10" r="5"/></svg>'
        '<svg viewBox="0 0 800 400"><rect width="800" height="400" fill="var(--surface)"/>'
        '<line x1="20" y1="300" x2="700" y2="80" stroke="var(--accent)" stroke-width="4"/>'
        '<text x="40" y="60" fill="var(--ink)">Hit rate curve</text><script>alert(1)</script></svg></div>'
    )
    svg = extract_slide_svg(frag)
    assert svg is not None
    assert 'xmlns="http://www.w3.org/2000/svg"' in svg
    assert f"--accent: {COLORS['--accent']}" in svg
    assert f'fill="{COLORS["--surface"]}"' in svg and f'stroke="{COLORS["--accent"]}"' in svg
    assert "Hit rate curve" in svg and "<script" not in svg


def test_export_endpoints_vector_slides_and_local_notes_sync(settings):
    from backend.authoring.export import notes_key

    mock = MockProvider()

    def svg_model(req):
        text = " ".join(m.text for m in req.messages)
        if req.model == "mock-grader":
            ch = re.search(r"You are writing chapter (\d+)", text)
            if ch is None:
                skeleton = [{k: s[k] for k in ("chapter", "role", "headline", "recap_after")} for s in PLAN["slides"]]
                return reply(json.dumps(dict(PLAN, slides=skeleton)))
            n = int(ch.group(1))
            return reply(json.dumps({"slides": [s for s in PLAN["slides"] if s["chapter"] == n]}))
        if req.model == "mock-vision":
            return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
        n = _current_slide(text)
        if n == 1:
            return reply(slide_json("Visual"))
        return reply(slide_json(f"Slide {n}"))

    class Drawing(FakeRenderer):
        """Slide 1 comes back as the engine draws it; the others like the hand-written HTML of older lectures."""

        async def render(self, page):
            result = await super().render(page)
            by_engine = "Visual" in drawn_text(page)
            result.html = ('<div xmlns="http://www.w3.org/1999/xhtml" class="slide s-host"><svg></svg>Visual</div>' if by_engine
                           else "<div><h1>Plain</h1><math><mi>E</mi></math></div>")
            return result

    @asynccontextmanager
    async def drawing():
        yield Drawing()

    mock.push(*([svg_model] * 48))
    svc, client = _client(settings, mock, drawing)
    with client:
        # provider == "none" is rejected explicitly
        none_cfg = settings.model_copy(update={"llm_provider": "none", "gemini_api_key": "fake-key"})
        _, blocked_client = _client(none_cfg, mock, _fake_factory())
        with blocked_client:
            r_none = blocked_client.post("/api/projects/generate", json={"prompt": "caching"})
            assert r_none.status_code == 503 and "none" in r_none.json()["detail"]

        gid = client.post(
            "/api/projects/generate",
            json={"prompt": "caching", "notes": "Hit rate threshold matters.", "depth": "math", "length": "short"},
        ).json()["generation_id"]
        client.portal.call(svc.generations.wait_all)
        pid = client.get(f"/api/generations/{gid}").json()["project_id"]

        detail = client.get(f"/api/projects/{pid}").json()
        assert detail["has_pdf"] is True and detail["has_html_deck"] is True
        assert detail["slides"][0]["has_html"] is True and detail["slides"][0]["has_svg"] is True
        assert detail["slides"][1]["has_html"] is True and detail["slides"][1]["has_svg"] is False

        # Individual exports & headers
        r_png_dl = client.get(f"/api/projects/{pid}/slides/0.png?download=1")
        assert r_png_dl.status_code == 200 and "attachment;" in r_png_dl.headers["content-disposition"]

        r_html = client.get(f"/api/projects/{pid}/slides/0.html")
        assert r_html.status_code == 200 and "text/html" in r_html.headers["content-type"]
        assert "Visual" in r_html.text and "1 / 8" in r_html.text and "--s-blue" in r_html.text

        r_svg = client.get(f"/api/projects/{pid}/slides/0.svg?download=1")
        assert r_svg.status_code == 200 and "image/svg+xml" in r_svg.headers["content-type"]
        assert "attachment;" in r_svg.headers["content-disposition"] and "foreignObject" in r_svg.text and "Visual" in r_svg.text
        assert client.get(f"/api/projects/{pid}/slides/1.svg").status_code == 404

        r_pdf = client.get(f"/api/projects/{pid}/export/deck.pdf")
        assert r_pdf.status_code == 200 and r_pdf.content.startswith(b"%PDF")

        r_deck_html = client.get(f"/api/projects/{pid}/export/slides.html")
        assert r_deck_html.status_code == 200 and "Print / Save Vector PDF" in r_deck_html.text
        assert "<math>" in r_deck_html.text and "Visual" in r_deck_html.text and "--s-blue" in r_deck_html.text

        # Local offline notes.md saved in StorageBackend and updated on slide note save
        nkey = notes_key("local", pid)
        assert svc.storage.exists(nkey)
        assert "Course Framing" in svc.storage.load_bytes(nkey).decode("utf-8")

        client.put(f"/api/projects/{pid}/slides/0/notes", json={"bullets": ["Break-even hit rate > 0.1"]})
        md_resp = client.get(f"/api/projects/{pid}/export/notes.md")
        assert md_resp.status_code == 200 and "Break-even hit rate > 0.1" in md_resp.text
        assert "Break-even hit rate > 0.1" in svc.storage.load_bytes(nkey).decode("utf-8")

        assert client.delete(f"/api/projects/{pid}").status_code == 204
        assert not svc.storage.exists(nkey)


def test_human_paced_roles_and_8020_prompts():
    new_roles = ("intro", "overview", "section_intro", "summary")
    for role in new_roles:
        oslide = OutlineSlide.model_validate({"chapter": 1, "role": role, "headline": f"{role} slide", "recap_after": False})
        assert oslide.role == role

    paced_slides = [
        dict(PLAN["slides"][0], role=role, headline=f"Claim {i + 1}: {role}")
        for i, role in enumerate(new_roles)
    ]
    plan = LecturePlan.model_validate(dict(PLAN, slides=paced_slides))
    assert [s.role for s in plan.slides] == list(new_roles)

    short_prompt = outline_prompt("caching", "", "implementation", "short")
    medium_prompt = outline_prompt("caching", "", "implementation", "medium")
    assert "history" not in short_prompt.lower()
    assert "section_intro" in medium_prompt and "summary" in medium_prompt and "overview" in medium_prompt
    for text in (PACING_AND_DEPTH.lower(), short_prompt.lower(), PLAN_SYSTEM.lower()):
        assert "80/20" in text or "practical" in text

    outline = LectureOutline.model_validate(dict(PLAN, slides=[
        {k: s[k] for k in ("chapter", "role", "headline", "recap_after")}
        for s in PLAN["slides"]
    ]))
    chap = chapter_prompt(outline, 1, "caching", "", "implementation", "medium").lower()
    assert "toy" in chap or "concrete" in chap or "gradual" in chap
    assert "predict" in PACING_AND_DEPTH.lower()  # the question comes before the slide that answers it

