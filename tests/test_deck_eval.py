"""The lecture quality suite: plan checks, the score, the topic set, the per-topic runner and the CLI.

Everything runs offline: the runner is driven by ``MockProvider`` with a scripted
dispatcher and a fake renderer, so no model or browser is called.
"""

from __future__ import annotations

import copy
import io
import json
import re
from datetime import date

import pytest
from PIL import Image

import scripts.deck_eval as deck_eval
from backend.authoring.plan import LecturePlan
from backend.authoring.plan_prompts import LENGTHS
from backend.authoring.render import Anchor, RenderResult
from backend.config import Settings
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.llm.schemas import ImagePart, TokenUsage
from backend.telemetry.recorder import CallOutcome
from evals.deck_report import gallery_html, report_markdown
from evals.deck_scoring import WEIGHTS, deck_score, plan_checks, suite_summary
from evals.deck_topics import DEPTHS, Topic, load_topics, parse_topics, select_topics

ROLES = ["title", "intro", "concept", "worked_example", "summary", "concept", "application", "practice"]
DETAIL_KEYS = ("headline", "key_message", "content", "visual", "talk_track", "check_question", "check_answer",
               "misconception")

GOOD = {
    "title": "Delta hedging: keeping a short option position market-neutral",
    "short_title": "Delta hedging",
    "audience": "Quant trainees who know basic calculus",
    "big_idea": "A short option can be neutralised by holding the right amount of the underlying",
    "why": "A short call loses money when the stock rises, and the loss is unbounded. "
           "Delta hedging turns that directional risk into a small, manageable one.",
    "hook": "A desk sells 10,000 calls at 09:30 and the stock jumps 4% before lunch.",
    "prerequisites": [
        {"concept": "Partial derivatives", "why_needed": "delta is a derivative",
         "refresher": "a derivative measures how an output changes as one input changes",
         "check_question": "What is the derivative of x squared at x equals 3?"},
        {"concept": "Normal distribution", "why_needed": "the pricing formula uses it",
         "refresher": "a bell curve set by a mean and a standard deviation",
         "check_question": "About what share of a normal distribution lies within one standard deviation?"},
    ],
    "objectives": [
        "Compute the delta of a European call",
        "Size a hedge for a given option position",
        "Explain why the hedge must be rebalanced as the price moves",
    ],
    "chapters": [
        {"title": "Why a short option is risky", "why": "The loss depends on the stock path.",
         "objectives": ["Describe the directional exposure of a short call"], "prerequisites": ["Partial derivatives"],
         "misconceptions": ["A short call only loses if it finishes in the money"], "key_concepts": ["delta"]},
        {"title": "Hedging with the underlying", "why": "Holding the stock cancels the first-order move.",
         "objectives": ["Size a hedge"], "prerequisites": ["Normal distribution"],
         "misconceptions": ["A hedge stays right once set"], "key_concepts": ["rebalancing"]},
    ],
    "slides": [
        {"chapter": 1, "role": ROLES[0], "headline": "Delta hedging lets a trader hold a short option without betting on direction.",
         "key_message": "the goal", "content": ["hedge ratio"], "visual": "title card", "talk_track": ["welcome"],
         "check_question": "What does hedging remove?", "check_answer": "directional risk", "misconception": "none",
         "recap_after": False},
        {"chapter": 1, "role": ROLES[1], "headline": "A short option loses money as the stock moves, and the loss grows with the move.",
         "key_message": "the risk", "content": ["short call payoff"], "visual": "payoff line", "talk_track": ["intuition"],
         "check_question": "Which way does a short call lose?", "check_answer": "when the stock rises", "misconception": "none",
         "recap_after": False},
        {"chapter": 1, "role": ROLES[2], "headline": "Delta measures how much the option price moves for a one-unit stock move.",
         "key_message": "delta", "content": ["delta = N(d1)"], "visual": "slope", "talk_track": ["define it"],
         "check_question": "Delta of a deep in-the-money call?", "check_answer": "about one", "misconception": "none",
         "recap_after": False},
        {"chapter": 1, "role": ROLES[3], "headline": "A worked example sizes the hedge for 10,000 calls with delta 0.55.",
         "key_message": "the arithmetic", "content": ["5,500 shares"], "visual": "table", "talk_track": ["walk it"],
         "check_question": "How many shares for delta 0.4 on 10,000 calls?", "check_answer": "4,000", "misconception": "none",
         "recap_after": True},
        {"chapter": 2, "role": ROLES[4], "headline": "Recap: the hedge removes first-order exposure to the stock price.",
         "key_message": "the summary", "content": ["first order"], "visual": "list", "talk_track": ["recap"],
         "check_question": "What is left after hedging?", "check_answer": "second-order risk", "misconception": "none",
         "recap_after": False},
        {"chapter": 2, "role": ROLES[5], "headline": "Rebalancing is needed because delta changes as the stock moves.",
         "key_message": "gamma", "content": ["gamma"], "visual": "curve", "talk_track": ["why it drifts"],
         "check_question": "Why does the hedge drift?", "check_answer": "delta changes", "misconception": "none",
         "recap_after": False},
        {"chapter": 2, "role": ROLES[6], "headline": "A market maker rebalances several times a day on a liquid name.",
         "key_message": "practice", "content": ["costs"], "visual": "timeline", "talk_track": ["trade-off"],
         "check_question": "What limits how often you rebalance?", "check_answer": "transaction costs", "misconception": "none",
         "recap_after": False},
        {"chapter": 2, "role": ROLES[7], "headline": "Practice: compute the hedge for a short put with delta minus 0.3.",
         "key_message": "drill", "content": ["sign"], "visual": "none", "talk_track": ["try it"],
         "check_question": "Is the hedge a buy or a sell?", "check_answer": "buy", "misconception": "none",
         "recap_after": True},
    ],
}


def _plan(mutate=None) -> LecturePlan:
    data = copy.deepcopy(GOOD)
    if mutate:
        mutate(data)
    return LecturePlan.model_validate(data)


def _passes(plan: LecturePlan, length: str = "short") -> dict[str, bool]:
    return plan_checks(plan, length)


# ---------------------------------------------------------------- plan checks


def test_good_plan_passes_every_check():
    checks = _passes(_plan())
    assert len(checks) == 13
    assert all(checks.values()), [k for k, v in checks.items() if not v]


@pytest.mark.parametrize("check, mutate, length", [
    ("why_two_sentences", lambda d: d.update(why="Only one sentence here."), "short"),
    ("hook_present", lambda d: d.update(hook="  "), "short"),
    ("prerequisites_2_to_5", lambda d: d.update(prerequisites=d["prerequisites"][:1]), "short"),
    ("prerequisites_2_to_5", lambda d: d.update(prerequisites=d["prerequisites"] * 3), "short"),
    ("prerequisites_have_refresher_and_check",
     lambda d: d["prerequisites"][1].update(check_question=""), "short"),
    ("objectives_3_to_5", lambda d: d.update(objectives=d["objectives"][:2]), "short"),
    ("objectives_not_understand_or_learn",
     lambda d: d["objectives"].__setitem__(0, "Understand delta hedging"), "short"),
    ("objectives_not_understand_or_learn",
     lambda d: d["objectives"].__setitem__(1, "learn how to size a hedge"), "short"),
    ("slide_count_in_range", lambda d: None, "long"),  # 8 slides is too few for a long lecture
    ("opening_roles", lambda d: d["slides"][0].update(role="concept"), "short"),
    ("opening_roles", lambda d: [s.update(role="concept") for s in d["slides"][1:5]], "short"),
    ("closing_roles", lambda d: [s.update(role="concept") for s in d["slides"][-3:]], "short"),
    ("has_worked_example", lambda d: [s.update(role="concept") for s in d["slides"] if s["role"] == "worked_example"],
     "short"),
    ("recap_point_per_chapter", lambda d: d["slides"][7].update(recap_after=False), "short"),
    ("headlines_within_95_chars", lambda d: d["slides"][2].update(headline="Delta " + "measures " * 12 + "things."),
     "short"),
    ("headlines_are_sentences", lambda d: d["slides"][2].update(headline="Delta hedging"), "short"),
])
def test_each_plan_check_fails_when_its_rule_is_broken(check, mutate, length):
    checks = _passes(_plan(mutate), length)
    assert checks[check] is False


def test_slide_count_uses_the_length_range():
    spec = LENGTHS["short"]
    assert _passes(_plan(), "short")["slide_count_in_range"] is (spec.min_slides <= 8 <= spec.max_slides)
    assert _passes(_plan(), None)["slide_count_in_range"] is True  # all lengths together: 5 to 30


def test_empty_plan_fails_the_slide_checks_without_crashing():
    checks = plan_checks(_plan(lambda d: d.update(slides=[])), "short")
    assert checks["opening_roles"] is False and checks["closing_roles"] is False
    assert checks["headlines_are_sentences"] is False and checks["recap_point_per_chapter"] is False


# ---------------------------------------------------------------- score


def _quality(**overrides) -> dict:
    base = {"slides": 8, "clean_first_pass_rate": 1.0, "clean_final_rate": 1.0, "repaired": 0, "fresh_attempts": 0,
            "fallbacks": 0, "computed": 0, "mean_coverage": 0.6, "mean_seconds": 10.0}
    return base | overrides


def test_weights_add_up_to_one_hundred():
    assert sum(WEIGHTS.values()) == 100
    assert WEIGHTS["plan_checks"] == 30 and WEIGHTS["clean_final_rate"] == 35


def test_perfect_deck_scores_one_hundred():
    result = deck_score({k: True for k in range(13)}, _quality(), seconds=60, cost_usd=0.5)
    assert result["score"] == 100.0
    assert result["metrics"]["failed_plan_checks"] == []


def test_empty_deck_scores_zero():
    result = deck_score({k: False for k in range(13)}, _quality(slides=0, clean_first_pass_rate=0.0,
                                                              clean_final_rate=0.0, mean_coverage=0.0),
                        seconds=1, cost_usd=None)
    assert result["score"] == 0.0


def test_partial_deck_matches_the_documented_weights():
    checks = {f"c{i}": i < 4 for i in range(8)}  # 4 of 8 pass: 15 of 30
    quality = _quality(clean_final_rate=0.5, clean_first_pass_rate=0.5, fallbacks=2, mean_coverage=0.3)
    result = deck_score(checks, quality, seconds=90, cost_usd=0.25)
    # plan 15 + final 17.5 + first 7.5 + fallbacks (1 - 2/8) * 10 = 7.5 + coverage (0.3 / 0.6) * 10 = 5
    assert result["score"] == 52.5
    assert result["components"] == {"plan_checks": 15.0, "clean_final_rate": 17.5, "clean_first_pass_rate": 7.5,
                                    "no_fallbacks": 7.5, "mean_coverage": 5.0}


def test_coverage_above_target_earns_full_points_and_time_and_cost_are_not_scored():
    quick = deck_score({"a": True}, _quality(mean_coverage=0.95), seconds=5, cost_usd=0.01)
    slow = deck_score({"a": True}, _quality(mean_coverage=0.95), seconds=900, cost_usd=40.0)
    assert quick["components"]["mean_coverage"] == 10.0
    assert quick["score"] == slow["score"] == 100.0
    assert slow["seconds"] == 900 and slow["cost_usd"] == 40.0  # reported


@pytest.mark.parametrize("quality", [
    _quality(clean_final_rate=7.0, clean_first_pass_rate=-3.0, fallbacks=99, mean_coverage=40.0),
    _quality(clean_final_rate=None, clean_first_pass_rate=None, fallbacks=0, mean_coverage=None),
])
def test_score_stays_within_zero_and_one_hundred(quality):
    score = deck_score({"a": True, "b": False}, quality, seconds=1, cost_usd=None)["score"]
    assert 0.0 <= score <= 100.0


def test_suite_summary_counts_failures_and_totals():
    results = [
        {"id": "a", "error": None, "score": 80.0, "seconds": 120, "cost_usd": 0.5, "unpriced_calls": 1,
         "quality": _quality(slides=8, fallbacks=1, repaired=2, fresh_attempts=1)},
        {"id": "b", "error": None, "score": 40.0, "seconds": 60, "cost_usd": 0.25, "unpriced_calls": 0,
         "quality": _quality(slides=6, fallbacks=0, repaired=0, fresh_attempts=0)},
        {"id": "c", "error": "RoutingError: no model", "score": None, "seconds": 3, "cost_usd": 0.0,
         "unpriced_calls": 0, "quality": None},
    ]
    summary = suite_summary(results)
    assert summary["topics"] == 3 and summary["failed"] == 1 and summary["scored"] == 2
    assert summary["mean_score"] == 60.0 and summary["min_score"] == 40.0
    assert summary["worst"][0] == {"id": "c", "score": None, "error": "RoutingError: no model"}
    assert summary["worst"][1]["id"] == "b"
    assert summary["slides"] == 14 and summary["fallbacks"] == 1 and summary["repaired"] == 2
    assert summary["fresh_attempts"] == 1 and summary["unpriced_calls"] == 1
    assert summary["seconds"] == 183.0 and summary["cost_usd"] == 0.75


def test_suite_summary_of_nothing_has_no_mean():
    summary = suite_summary([])
    assert summary["topics"] == 0 and summary["mean_score"] is None and summary["min_score"] is None


# ---------------------------------------------------------------- topics file


def test_topics_file_has_fifteen_valid_unique_entries():
    topics = load_topics()
    assert len(topics) == 15
    assert len({t.id for t in topics}) == 15
    assert all(t.depth in DEPTHS and t.length in LENGTHS for t in topics)
    assert all(t.prompt for t in topics)


def test_topics_mix_lengths_and_depths_and_carry_notes_once():
    topics = load_topics()
    lengths = [t.length for t in topics]
    assert lengths.count("short") == 3 and lengths.count("long") == 3
    assert {t.depth for t in topics} == set(DEPTHS)
    with_notes = [t for t in topics if t.notes]
    assert [t.id for t in with_notes] == ["kubernetes-pods-services"]
    assert len(with_notes[0].notes.splitlines()) >= 15


def test_parse_topics_rejects_bad_entries():
    good = {"id": "x", "prompt": "p", "depth": "math", "length": "short"}
    assert parse_topics([good])[0].notes == ""
    with pytest.raises(ValueError, match="non-empty"):
        parse_topics([])
    with pytest.raises(ValueError, match="used twice"):
        parse_topics([good, dict(good)])
    with pytest.raises(ValueError, match="depth"):
        parse_topics([good | {"depth": "vibes"}])
    with pytest.raises(ValueError, match="length"):
        parse_topics([good | {"length": "epic"}])
    with pytest.raises(ValueError, match="missing"):
        parse_topics([good | {"prompt": " "}])


def test_select_topics_keeps_order_and_rejects_unknown_ids():
    topics = load_topics()
    picked = select_topics(topics, ["btree-indexes", "backpropagation"])
    assert [t.id for t in picked] == ["btree-indexes", "backpropagation"]
    assert len(select_topics(topics, None)) == 15
    with pytest.raises(ValueError, match="unknown topic"):
        select_topics(topics, ["no-such-topic"])


# ---------------------------------------------------------------- runner


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (16, 9), (250, 250, 250)).save(buf, format="PNG")
    return buf.getvalue()


def _current_slide(text: str) -> int:
    match = re.search(r"^>> (\d+)\.", text, re.M)
    return int(match.group(1)) if match else 0


def dispatch(req):
    """One scripted answer per call: the plan (outline, then each chapter), a passing review, and slide HTML."""
    text = " ".join(m.text for m in req.messages)
    if req.model == "mock-grader":
        chapter = re.search(r"You are writing chapter (\d+)", text)
        if chapter is None:
            skeleton = [{k: s[k] for k in ("chapter", "role", "headline", "recap_after")} for s in GOOD["slides"]]
            return reply(json.dumps(dict(GOOD, slides=skeleton)))
        n = int(chapter.group(1))
        return reply(json.dumps({"slides": [{k: s[k] for k in DETAIL_KEYS} for s in GOOD["slides"]
                                            if s["chapter"] == n]}))
    if req.model == "mock-vision":
        return reply(json.dumps({"pass": True, "problems": [], "fix": ""}))
    n = _current_slide(text)
    if any(isinstance(p, ImagePart) for m in req.messages for p in m.parts):  # the repair pass
        return reply(json.dumps({"html": f"<div data-anchor='fixed'><h1>Slide {n} repaired</h1></div>"}))
    bad = " BAD" if n == 3 else ""  # slide 3 has a layout problem on its first render only
    return reply(json.dumps({"html": f"<div data-anchor='claim'><h1>Slide {n}{bad}</h1></div>"}))


class FakeRenderer:
    async def render(self, page: str) -> RenderResult:
        issues = ["text runs past the right edge"] if "BAD" in page else []
        return RenderResult(_png(), text=re.sub(r"<[^>]+>", " ", page), issues=issues, coverage=0.8,
                            anchors=[Anchor("claim", (100, 50, 900, 120))])


def _mock() -> MockProvider:
    mock = MockProvider()
    mock.push(*([dispatch] * 64))
    return mock


def _router_factory(settings: Settings, mock: MockProvider):
    return lambda log: ModelRouter(settings, {"mock": mock}, recorder=log)


SHORT_TOPIC = Topic(id="btree-indexes", prompt="B-trees for indexes", depth="implementation", length="short")


@pytest.mark.anyio
async def test_run_topic_builds_saves_pngs_and_scores(settings, tmp_path):
    mock = _mock()
    result = await deck_eval.run_topic(SHORT_TOPIC, make_router=_router_factory(settings, mock),
                                       renderer=FakeRenderer(), run_dir=tmp_path, today=date(2026, 12, 12))

    assert result["error"] is None
    assert all(result["checks"].values())  # the good plan passes every check
    assert 0.0 <= result["score"] <= 100.0 and result["score_detail"]["score"] == result["score"]

    topic_dir = tmp_path / SHORT_TOPIC.id
    names = sorted(p.name for p in topic_dir.glob("*.png"))
    assert names == [f"{i:02d}.png" for i in range(1, 9)]
    assert (topic_dir / "01.png").read_bytes().startswith(b"\x89PNG")

    rows = result["slide_rows"]
    assert len(rows) == 8 and rows[0]["file"] == "btree-indexes/01.png" and rows[0]["role"] == "title"
    assert rows[2]["problems"] == ["text runs past the right edge"] and rows[2]["repaired"] is True
    assert result["quality"]["slides"] == 8 and result["quality"]["repaired"] == 1
    assert result["quality"]["clean_first_pass_rate"] == pytest.approx(7 / 8)  # slide 3 was not clean first time
    assert result["quality"]["clean_final_rate"] == 1.0
    assert result["calls"] > 0


@pytest.mark.anyio
async def test_run_topic_counts_calls_with_no_known_price(settings, tmp_path):
    result = await deck_eval.run_topic(SHORT_TOPIC, make_router=_router_factory(settings, _mock()),
                                       renderer=FakeRenderer(), run_dir=tmp_path, today=date(2026, 12, 12))
    # the test models have no price in the table: cost is 0 and every call is reported as unpriced
    assert result["cost_usd"] == 0.0 and result["unpriced_calls"] == result["calls"] > 0


@pytest.mark.anyio
async def test_a_failing_topic_is_recorded_and_the_run_goes_on(settings, tmp_path):
    no_grader = settings.model_copy(update={"deep_grader_model": None})
    failed = await deck_eval.run_topic(SHORT_TOPIC, make_router=_router_factory(no_grader, _mock()),
                                       renderer=FakeRenderer(), run_dir=tmp_path, today=date(2026, 12, 12))
    assert failed["error"].startswith("RoutingError") and failed["score"] is None and failed["checks"] is None
    assert failed["slide_rows"] == []

    ok = await deck_eval.run_topic(SHORT_TOPIC, make_router=_router_factory(settings, _mock()),
                                   renderer=FakeRenderer(), run_dir=tmp_path, today=date(2026, 12, 12))
    assert ok["error"] is None

    summary = suite_summary([failed, ok])
    assert summary["failed"] == 1 and summary["scored"] == 1


def test_cost_uses_the_price_in_force_and_flags_unknown_models():
    priced = CallOutcome(role="deep_grader", model="gemini-4-carbon", latency_ms=1.0,
                         tokens=TokenUsage(input_tokens=1_000_000))
    unknown = CallOutcome(role="author", model="mock-teacher", latency_ms=1.0,
                          tokens=TokenUsage(input_tokens=10))
    total, unpriced = deck_eval._cost([priced, unknown], date(2026, 12, 12))
    assert total == pytest.approx(4.0) and unpriced == 1  # 1M input tokens at the 2026-12-01 price of $4 per 1M


# ---------------------------------------------------------------- CLI


def test_dry_run_prints_every_topic_without_a_key(capsys, monkeypatch):
    monkeypatch.setattr(deck_eval, "get_settings", lambda: pytest.fail("dry run must not read settings"))
    assert deck_eval.main(["--dry-run"]) == 0
    out = capsys.readouterr().out
    assert out.count("\n") >= 16 and "btree-indexes" in out and "vaccines-immune-training" in out
    assert "15 topic(s)" in out


def test_refuses_without_a_key_and_without_a_browser(capsys, monkeypatch):
    monkeypatch.setattr(deck_eval, "get_settings", lambda: Settings(_env_file=None, gemini_api_key=None))
    assert deck_eval.main(["--topics", "btree-indexes"]) == 2
    assert "GEMINI_API_KEY" in capsys.readouterr().err

    monkeypatch.setattr(deck_eval, "get_settings", lambda: Settings(_env_file=None, gemini_api_key="test-key"))
    monkeypatch.setattr(deck_eval, "find_browser", lambda override=None: None)
    assert deck_eval.main(["--topics", "btree-indexes"]) == 2
    assert "Chrome or Edge" in capsys.readouterr().err


def test_unknown_topic_is_refused_with_exit_code_two(capsys):
    assert deck_eval.main(["--topics", "nope", "--dry-run"]) == 2
    assert "unknown topic" in capsys.readouterr().err


# ---------------------------------------------------------------- report text


def _result(**overrides) -> dict:
    base = {"id": "btree-indexes", "prompt": "p", "depth": "implementation", "length": "short", "error": None,
            "score": 88.5, "seconds": 300.0, "cost_usd": 0.1234, "unpriced_calls": 0,
            "quality": _quality(slides=2, fallbacks=0, repaired=1, fresh_attempts=0, computed=1,
                                clean_first_pass_rate=0.5, clean_final_rate=1.0),
            "slide_rows": [{"number": 1, "file": "btree-indexes/01.png", "role": "title",
                            "headline": "A <b>bold</b> claim.", "problems": [], "fallback": False},
                           {"number": 2, "file": "btree-indexes/02.png", "role": "concept",
                            "headline": "Second claim here.", "problems": ["overflow"], "fallback": True}]}
    return base | overrides


failed_row = {"id": "bad-topic", "prompt": "p", "depth": "math", "length": "long", "error": "RoutingError: x",
              "score": None, "seconds": 2.0, "cost_usd": 0.0, "unpriced_calls": 0, "quality": None, "slide_rows": []}


def test_markdown_report_has_a_row_per_topic_and_marks_failures():
    results = [_result(), failed_row]
    summary = suite_summary(results)
    text = report_markdown(results, summary, stamp="20261212-100000")
    assert "| btree-indexes | short | 2 | 88.5 | 50% | 100% | 1 | 0 | 0 | 1 | 5.0 | 0.1234 |" in text
    assert "| bad-topic | long | failed |" in text
    assert "## Failed topics" in text and "bad-topic: RoutingError: x" in text


def test_gallery_links_pngs_relatively_and_escapes_text():
    page = gallery_html([_result(), failed_row], stamp="20261212-100000")
    assert "src='btree-indexes/01.png'" in page and "src='btree-indexes/02.png'" in page
    assert "A &lt;b&gt;bold&lt;/b&gt; claim." in page and "<b>bold</b>" not in page
    assert "fallback" in page and "overflow" in page
    assert "failed: RoutingError: x" in page
