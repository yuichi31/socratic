"""What a slide is made of: the JSON the author writes and the slide engine draws.

The author supplies the idea and the data; it never places anything. The engine (frontend/src/slides, built into
``engine/``) composes the slide, spaces the labels and does the arithmetic, both in the page that is photographed
and live in the lesson. ``frontend/src/slides/types.ts`` mirrors these models; tests/test_slide_spec.py compares them.

``problems`` lists what a reader would mind and only the author can fix: too many words, links to nothing.
"""

from __future__ import annotations

import re
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator

_TAG = re.compile(r"(?<!<)</?[a-zA-Z][^<>]*>(?!>)")  # an HTML tag, but not a live number: <<price(r)|$0>>


def _text(value: Any) -> Any:
    """A label may arrive as a number or null; stray HTML tags are not text."""
    if value is None:
        return ""
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return value
    return _TAG.sub("", str(value)).strip()


def _tone(value: Any) -> Any:
    known = {"orange": "amber", "yellow": "amber", "purple": "violet", "gray": "grey", "black": "ink", "rose": "red",
             "indigo": "blue", "muted": "grey", "accent": "blue", "teal": "green", "pink": "violet"}
    if not isinstance(value, str):
        return None
    value = known.get(value.strip().lower(), value.strip().lower())
    return value if value in TONES else None


TONES = ("ink", "grey", "blue", "green", "amber", "red", "violet")
Text = Annotated[str, BeforeValidator(_text)]
Num = Union[float, str]  # a number, or a formula that uses the slide's values
Tone = Annotated[Optional[Literal["ink", "grey", "blue", "green", "amber", "red", "violet"]], BeforeValidator(_tone)]


class _Part(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Value(_Part):
    id: str
    label: Text = ""
    value: float
    min: Optional[float] = None
    max: Optional[float] = None
    step: Optional[float] = None
    format: Text = ""


class Axis(_Part):
    label: Text = ""
    min: Optional[Num] = None
    max: Optional[Num] = None
    format: Text = ""
    log: bool = False


class Curve(_Part):
    name: Text = ""
    f: str
    tone: Tone = None
    dashed: bool = False
    from_: Optional[Num] = Field(default=None, alias="from")
    to: Optional[Num] = None


class DataSeries(_Part):
    name: Text = ""
    points: list[list[Num]] = Field(min_length=1)
    tone: Tone = None
    line: bool = False


class Mark(_Part):
    x: Num
    y: Optional[Num] = None
    label: Text = ""
    tone: Tone = None
    drop: bool = False


class Band(_Part):
    from_: Num = Field(alias="from")
    to: Num
    axis: Literal["x", "y"] = "x"
    label: Text = ""
    tone: Tone = None


class Rule(_Part):
    x: Optional[Num] = None
    y: Optional[Num] = None
    label: Text = ""
    tone: Tone = None


class Area(_Part):
    under: str
    over: Optional[str] = None
    from_: Optional[Num] = Field(default=None, alias="from")
    to: Optional[Num] = None
    label: Text = ""
    tone: Tone = None


class Plot(_Part):
    type: Literal["plot"]
    x: Axis
    y: Axis
    curves: list[Curve] = []
    data: list[DataSeries] = []
    points: list[Mark] = []
    bands: list[Band] = []
    rules: list[Rule] = []
    area: Optional[Area] = None


class BarPart(_Part):
    label: Text = ""
    value: Num
    tone: Tone = None


class Bar(_Part):
    label: Text
    value: Optional[Num] = None
    tone: Tone = None
    note: Text = ""
    parts: Optional[list[BarPart]] = None


class BarRule(_Part):
    value: Num
    label: Text = ""


class Bars(_Part):
    type: Literal["bars"]
    bars: list[Bar] = Field(min_length=1)
    format: Text = ""
    max: Optional[Num] = None
    rule: Optional[BarRule] = None


class FlowNode(_Part):
    id: Text
    label: Text
    sub: Text = ""
    tone: Tone = None
    shape: Literal["box", "round", "choice", "store"] = "box"


class FlowEdge(_Part):
    from_: Text = Field(alias="from")
    to: Text
    label: Text = ""
    dashed: bool = False
    tone: Tone = None


class Flow(_Part):
    type: Literal["flow"]
    nodes: list[FlowNode] = Field(min_length=2)
    edges: list[FlowEdge] = []
    direction: Optional[Literal["across", "down"]] = None


class Message(_Part):
    from_: int = Field(alias="from")
    to: int
    label: Text
    dashed: bool = False
    tone: Tone = None


class Sequence(_Part):
    type: Literal["sequence"]
    actors: list[Text] = Field(min_length=2)
    messages: list[Message] = Field(min_length=1)


class Event(_Part):
    at: Text
    title: Text
    text: Text = ""
    tone: Tone = None


class Timeline(_Part):
    type: Literal["timeline"]
    events: list[Event] = Field(min_length=2)


class Grid(_Part):
    type: Literal["grid"]
    rows: Optional[list[Text]] = None
    cols: Optional[list[Text]] = None
    cells: list[list[Num]] = Field(min_length=1)
    row_title: Text = ""
    col_title: Text = ""
    heat: bool = True
    format: Text = ""
    focus: list[list[int]] = []


class Table(_Part):
    type: Literal["table"]
    cols: list[Text] = Field(min_length=2)
    rows: list[list[Text]] = Field(min_length=1)
    focus_col: Optional[int] = None
    focus_row: Optional[int] = None


class EquationPart(_Part):
    tex: str
    note: Text = ""
    tone: Tone = None


class Equation(_Part):
    type: Literal["equation"]
    parts: list[EquationPart] = Field(min_length=1)


class Step(_Part):
    say: Text
    tex: Optional[str] = None
    out: Text = ""


class Steps(_Part):
    type: Literal["steps"]
    steps: list[Step] = Field(min_length=2)


class TreeNode(_Part):
    id: Text
    label: Text
    parent: Optional[Text] = None
    edge: Text = ""
    tone: Tone = None


class Tree(_Part):
    type: Literal["tree"]
    nodes: list[TreeNode] = Field(min_length=2)


class DotGroup(_Part):
    label: Text
    count: Num
    tone: Tone = None


class Dots(_Part):
    type: Literal["dots"]
    groups: list[DotGroup] = Field(min_length=1)


class Cell(_Part):
    label: Text
    sub: Text = ""
    tone: Tone = None


class Arc(_Part):
    from_: int = Field(alias="from")
    to: int
    label: Text = ""
    tone: Tone = None
    weight: Optional[Num] = None


class Span(_Part):
    from_: int = Field(alias="from")
    to: int
    label: Text
    tone: Tone = None


class Cells(_Part):
    type: Literal["cells"]
    cells: list[Cell] = Field(min_length=2)
    arcs: list[Arc] = []
    spans: list[Span] = []


class Side(_Part):
    title: Text
    lines: list[Text] = []
    tone: Tone = None


class Versus(_Part):
    type: Literal["versus"]
    left: Side
    right: Side
    myth: bool = False


class CodeNote(_Part):
    line: int
    to: Optional[int] = None
    text: Text
    tone: Tone = None


class Code(_Part):
    type: Literal["code"]
    code: str
    notes: list[CodeNote] = []


class Number(_Part):
    type: Literal["number"]
    value: Text
    caption: Text = ""
    before: Text = ""


class Item(_Part):
    title: Text
    text: Text = ""


class Points(_Part):
    type: Literal["points"]
    items: list[Item] = Field(min_length=1)
    numbered: bool = False


class Route(_Part):
    type: Literal["route"]
    stops: list[Item] = Field(min_length=2)
    here: Optional[int] = None


class Drawing(_Part):
    type: Literal["drawing"]
    svg: str


FIGURES: tuple[type[_Part], ...] = (Plot, Bars, Dots, Flow, Sequence, Tree, Timeline, Route, Cells, Table, Grid, Equation,
                                    Steps, Versus, Code, Number, Points, Drawing)
Figure = Annotated[Union[Plot, Bars, Dots, Flow, Sequence, Tree, Timeline, Route, Cells, Table, Grid, Equation, Steps,
                         Versus, Code, Number, Points, Drawing], Field(discriminator="type")]


FIGURE_KINDS: tuple[str, ...] = tuple(f.model_fields["type"].annotation.__args__[0] for f in FIGURES)  # type: ignore[union-attr]


class SlideSpec(BaseModel):
    model_config = ConfigDict(extra="ignore")

    kind: Literal["title", "section", "content"] = "content"
    number: Optional[int] = None  # the chapter, printed large on a section slide
    headline: Text
    lede: Text = ""
    figure: Optional[Figure] = None
    notes: list[Text] = Field(default_factory=list)
    ask: Text = ""
    values: list[Value] = Field(default_factory=list)
    formulas: list[str] = Field(default_factory=list)

    @field_validator("notes", mode="before")
    @classmethod
    def _one_note(cls, value: Any) -> Any:
        return [value] if isinstance(value, str) and value.strip() else value or []

    @field_validator("values", "formulas", mode="before")
    @classmethod
    def _maybe_null(cls, value: Any) -> Any:
        return value or []

    @model_validator(mode="after")
    def _tidy(self) -> "SlideSpec":
        self.notes = [n for n in self.notes if n]
        return self

    def to_json(self) -> dict:
        """What the engine reads: short names, nothing empty."""
        return _bare(self.model_dump(by_alias=True))


def _bare(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _bare(v) for k, v in value.items()
                if v is not None and v != "" and v != [] and (v is not False or k == "heat")}
    if isinstance(value, list):
        return [_bare(v) for v in value]
    return int(value) if isinstance(value, float) and value.is_integer() else value


# --- what an author has to fix ---

HEADLINE_WORDS = 13
LEDE_WORDS = 24
NOTE_WORDS = 26
ASK_WORDS = 26
MAX_NOTES = 3
MAX_WORDS = 120  # everything on the slide except code


def words(text: str) -> int:
    text = re.sub(r"<<.*?>>|\$[^$]+\$", "x", text)
    return len(re.findall(r"[^\s]*\w[^\s]*", text))


def _all_text(value: Any, skip: tuple[str, ...] = ("type", "id", "from", "to", "parent", "tone", "shape", "format", "f",
                                                   "code", "svg", "tex", "direction", "axis", "under", "over")) -> int:
    if isinstance(value, dict):
        return sum(_all_text(v) for k, v in value.items() if k not in skip)
    if isinstance(value, list):
        return sum(_all_text(v) for v in value)
    return words(value) if isinstance(value, str) else 0


_LIVE_NUMBER = re.compile(r"<<.*?>>")


def problems(spec: SlideSpec) -> list[str]:
    out: list[str] = []

    def long(name: str, text: str, limit: int) -> None:
        n = words(text)
        if n > limit:
            out.append(f"the {name} is {n} words long: cut it to {limit - 3} or fewer")

    long("headline", spec.headline, HEADLINE_WORDS)
    long("lede", spec.lede, LEDE_WORDS)
    long("question in `ask`", spec.ask, ASK_WORDS)
    for i, note in enumerate(spec.notes, 1):
        long(f"note {i}", note, NOTE_WORDS)
    if len(spec.notes) > MAX_NOTES:
        out.append(f"there are {len(spec.notes)} notes and room for {MAX_NOTES}: keep the ones the figure doesn't already show")
    data = spec.to_json()
    total = _all_text({k: v for k, v in data.items() if k not in ("values", "formulas", "kind")})
    if total > MAX_WORDS:
        out.append(f"the slide has {total} words: cut it to {MAX_WORDS - 20} or fewer")
    f = spec.figure
    if isinstance(f, Flow):
        ids = {n.id for n in f.nodes}
        lost = sorted(({e.from_ for e in f.edges} | {e.to for e in f.edges}) - ids)
        if lost:
            out.append(f"arrows name boxes that don't exist: {', '.join(lost)}")
    if isinstance(f, Steps):
        ids = {v.id for v in spec.values if len(v.id) > 2}
        raw = sorted({i for step in f.steps for i in ids if re.search(rf"(?<![\\\w]){re.escape(i)}(?!\w)", _LIVE_NUMBER.sub("", step.tex or ""))})
        if raw:
            out.append(f"a calculation shows the name {', '.join(raw)}: write a symbol (S, r, n) or the number itself (<<{raw[0]}>>)")
    if isinstance(f, Plot) and not (f.curves or f.data):
        out.append("the plot has no curve and no data")
    if isinstance(f, Table) and any(len(row) != len(f.cols) for row in f.rows):
        out.append("every table row needs one cell per column")
    if f is None and spec.kind == "content" and not spec.notes:
        out.append("the slide has nothing but a headline: add a figure")
    return out


# --- the schema the author's reply is held to ---


def _flat(node: Any, defs: dict) -> Any:
    """JSON Schema without $ref, titles or defaults, and with optional fields as their plain type."""
    if isinstance(node, list):
        return [_flat(n, defs) for n in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        return _flat(defs[node["$ref"].split("/")[-1]], defs)
    out = {k: v for k, v in node.items() if k not in ("title", "default", "discriminator", "$defs")}
    for key in ("anyOf", "oneOf"):
        if key in out:
            options = [_flat(o, defs) for o in out.pop(key) if o.get("type") != "null"]
            if len(options) == 1:
                return out | options[0]
            out["anyOf"] = options
    if "const" in out:
        return {"type": "string", "enum": [out["const"]]}
    if "properties" in out:
        out["properties"] = {k: _flat(v, defs) for k, v in out["properties"].items()}
    if "items" in out:
        out["items"] = _flat(out["items"], defs)
    return out


def _schema() -> dict:
    raw = SlideSpec.model_json_schema(by_alias=True)
    out = _flat(raw, raw.get("$defs", {}))
    for hidden in ("kind", "number"):  # these follow from the plan, not from the author
        out["properties"].pop(hidden)
    out["required"] = ["headline", "notes", "ask"]
    return out


SPEC_SCHEMA: dict[str, Any] = _schema()
