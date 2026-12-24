"""Verified numbers for a planned slide: one code-execution call, parsed into facts and plot data.

Slide numbers (worked examples, formula results) and plot coordinates used to be typed by the model, and a
cheaper model drew lumpy or blank plots. Before a numeric slide is authored, the author's model writes and runs
Python (Gemini code execution) to compute every number and the plot points. This module owns that request, the
parsing of its reply, and the prompt text that hands the verified values to the author, the repair and the review.
It never fails a slide: when the computing goes wrong, the slide is authored without the numbers.
"""

from __future__ import annotations

import json
import logging
import math
import re
from typing import Annotated, Any, Optional

from pydantic import BaseModel, BeforeValidator, Field

from backend.authoring.plan import LecturePlan, PlannedSlide
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, TextPart

log = logging.getLogger(__name__)

# The author's model does the computing too: no extra role or config to set up.
COMPUTE_ROLE = "author"
COMPUTE_PURPOSE = "deck.compute"

MAX_POINTS_PER_SERIES = 200
MAX_SERIES = 6
MAX_FACTS = 24
# The author's prompt gets a sample: enough points to draw the curve, few enough to keep the prompt small.
PROMPT_POINTS = 40
SIG_FIGS = 4
# Asked of the model; a plot from fewer points looks lumpy when the author maps it into the SVG.
REQUESTED_POINTS = 24

COMPUTE_ROLES = frozenset({"worked_example", "derivation", "practice", "application", "comparison"})
# Orientation slides carry no numbers worth checking, whatever they mention.
NEVER_COMPUTE_ROLES = frozenset({"title", "intro", "overview", "objectives", "prerequisites", "section_intro"})

_DIGIT = re.compile(r"\d")
_PLOT_WORDS = re.compile(r"\b(?:plot|chart|curve|graph|histogram|axis|axes)(?:s|ed)?\b", re.IGNORECASE)
_FENCED_JSON = re.compile(r"```json[ \t]*\r?\n?(.*?)```", re.DOTALL | re.IGNORECASE)


def _text(value: Any) -> Any:
    """Models sometimes send a number or null where a label is meant: keep the text, drop the null."""
    if value is None:
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return value


Text = Annotated[str, BeforeValidator(_text)]


class Fact(BaseModel):
    label: Text
    value: Text
    unit: Text = ""


class Series(BaseModel):
    name: Text
    x_label: Text = ""
    y_label: Text = ""
    points: list[tuple[float, float]]


class SlideFacts(BaseModel):
    facts: list[Fact] = Field(default_factory=list)
    series: list[Series] = Field(default_factory=list)
    corrections: list[Text] = Field(default_factory=list)


def needs_compute(slide: PlannedSlide) -> bool:
    if slide.role in NEVER_COMPUTE_ROLES:
        return False
    if slide.role in COMPUTE_ROLES:
        return True
    if _DIGIT.search(" ".join([*slide.content, slide.visual])):
        return True
    return bool(_PLOT_WORDS.search(slide.visual))


COMPUTE_INSTRUCTIONS = """Write and run Python (use the code tool) to compute every quantity this slide states or needs, from the planned inputs. If the visual is a plot/chart, compute its data: at least 24 points per series over a sensible range, with axis labels and units. If a planned number is wrong, use the computed one and list the correction. Do not invent inputs that are not implied by the plan; when inputs are missing choose round illustrative ones and say so in a fact label. Finish your answer with exactly one ```json block: {"facts":[{"label","value","unit"}],"series":[{"name","x_label","y_label","points":[[x,y],...]}],"corrections":[...]}."""


def compute_prompt(plan: LecturePlan, index: int) -> str:
    slide = plan.slides[index]
    chapter = plan.chapter_of(slide)
    lines = [
        f"DECK: {plan.title}",
        f"Audience: {plan.audience}" if plan.audience else "",
        f"Chapter: {chapter.title}" if chapter else "",
        f"Slide headline: {slide.headline}",
        "Slide must state:",
        *[f"- {c}" for c in slide.content],
        f"Visual: {slide.visual}",
        f"Check question: {slide.check_question}" if slide.check_question else "",
        f"Check answer: {slide.check_answer}" if slide.check_answer else "",
    ]
    return "\n".join(line for line in lines if line) + "\n\n" + COMPUTE_INSTRUCTIONS


def _finite_number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if math.isfinite(value) else None


def _point(raw: Any) -> Optional[tuple[float, float]]:
    if not isinstance(raw, list) or len(raw) != 2:
        return None
    x, y = _finite_number(raw[0]), _finite_number(raw[1])
    return None if x is None or y is None else (x, y)


def _top_level_objects(text: str) -> list[str]:
    """Balanced ``{...}`` spans that are not inside another object; braces inside JSON strings are ignored."""
    spans: list[str] = []
    depth, start, in_string, escaped = 0, 0, False, False
    for i, ch in enumerate(text):
        if depth and in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
        elif ch == '"' and depth:
            in_string = True
        elif ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}" and depth:
            depth -= 1
            if depth == 0:
                spans.append(text[start : i + 1])
    return spans


def _last_json_text(text: str) -> Optional[str]:
    """The last fenced json block if there is one (the instructed form), else the last bare object."""
    fenced = _FENCED_JSON.findall(text)
    if fenced:
        return fenced[-1].strip()
    spans = _top_level_objects(text)
    return spans[-1] if spans else None


def _clean(payload: dict) -> dict:
    """Drop points that are not finite pairs of numbers, empty series, and anything past the caps."""
    raw_series = payload.get("series") or []
    if not isinstance(raw_series, list):
        raise ValueError("series is not a list")
    series = []
    for item in raw_series:
        if not isinstance(item, dict) or not isinstance(item.get("points"), list):
            raise ValueError("a series is not an object with a points list")
        points = [p for p in map(_point, item["points"]) if p is not None][:MAX_POINTS_PER_SERIES]
        if points:
            series.append({**item, "points": points})
    facts = payload.get("facts") or []
    if not isinstance(facts, list):
        raise ValueError("facts is not a list")
    return {**payload, "facts": facts[:MAX_FACTS], "series": series[:MAX_SERIES]}


def parse_facts(text: str) -> Optional[SlideFacts]:
    """The verified numbers in a model reply, or None when there are none usable."""
    body = _last_json_text(text)
    if body is None:
        return None
    try:
        payload = json.loads(body)
        if not isinstance(payload, dict):
            return None
        facts = SlideFacts.model_validate(_clean(payload))
    except ValueError:  # json.JSONDecodeError and pydantic's ValidationError are both ValueErrors
        return None
    # An object with none of the expected keys (e.g. an unrelated JSON reply) carries no numbers.
    return facts if (facts.facts or facts.series or facts.corrections) else None


async def compute_slide_facts(router: ModelRouter, plan: LecturePlan, index: int) -> Optional[SlideFacts]:
    slide = plan.slides[index]
    if plan.example is not None and plan.example.formulas:
        return None  # the slide engine evaluates the lecture's own formulas: its numbers can't be wrong or disagree
    if not needs_compute(slide):
        return None
    message = CanonicalMessage(role="user", parts=[TextPart(text=compute_prompt(plan, index))])
    try:
        reply = await router.generate(
            COMPUTE_ROLE, [message], code_execution=True, purpose=COMPUTE_PURPOSE
        )
        facts = parse_facts(reply.text)
    except Exception as exc:  # numbers are an upgrade, never a reason to fail a slide
        log.warning("slide %d: computing its numbers failed (%s); authoring without them", index + 1, exc)
        return None
    if facts is None:
        log.warning("slide %d: the compute reply had no usable numbers", index + 1)
    return facts


def _fact_line(fact: Fact) -> str:
    return f"{fact.label}: {fact.value}" + (f" {fact.unit}" if fact.unit else "")


def facts_only(facts: SlideFacts) -> str:
    """The single-line list of computed values, for the review prompt (no plot data)."""
    return "; ".join(_fact_line(f) for f in facts.facts)


def _sig(value: float) -> str:
    return f"{value:.{SIG_FIGS}g}"


def _downsample(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """At most PROMPT_POINTS points, spaced evenly and always including both ends of the range."""
    if len(points) <= PROMPT_POINTS:
        return list(points)
    last = len(points) - 1
    return [points[round(i * last / (PROMPT_POINTS - 1))] for i in range(PROMPT_POINTS)]


def facts_brief(facts: SlideFacts) -> str:
    """What the author, repair and review prompts are given. Empty when there is nothing to say."""
    if not (facts.facts or facts.series or facts.corrections):
        return ""
    lines = ["VERIFIED NUMBERS (computed by running code; use exactly these, do not recompute or round differently):"]
    lines += [f"- {_fact_line(f)}" for f in facts.facts]
    for s in facts.series:
        pairs = ", ".join(f"({_sig(x)},{_sig(y)})" for x, y in _downsample(s.points))
        lines.append(f"PLOT DATA {s.name} (x: {s.x_label}, y: {s.y_label}): [{pairs}]")
    if facts.series:
        lines.append("Map these points linearly into the SVG plot area; don't hand-draw the curve.")
    if facts.corrections:
        lines.append("Corrections to the plan: " + "; ".join(facts.corrections))
    return "\n".join(lines)
