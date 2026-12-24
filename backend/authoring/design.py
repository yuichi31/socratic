"""The page a slide is drawn in.

A new slide is a spec (``spec.py``): ``spec_page`` puts it in a page with the slide engine, which draws it and is then
photographed. The engine's script and stylesheet (fonts included) are built from frontend/src/slides into ``engine/``.

A stored slide is HTML: what the engine drew, or, for lectures made before the engine existed, a page the author model
wrote by hand. ``page_html`` wraps either; ``sanitize_fragment`` strips anything active or remote (the renderer also
blocks the network).
"""

from __future__ import annotations

import html
import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Iterable, Optional

ENGINE = Path(__file__).parent / "engine"
DRAWN = 's-host'  # the class on HTML the engine drew; it needs the engine's stylesheet

SLIDE_W, SLIDE_H = 1600, 900
FOOTER_H = 44  # the strip the shell reserves for the deck title and slide number
CONTENT_H = SLIDE_H - FOOTER_H

# For hand-written slides of older lectures: their HTML refers to these names, so the names stay.
COLORS: dict[str, str] = {
    "--bg": "#ffffff", "--surface": "#f3f4f8", "--line": "#d5d9e2", "--ink": "#15181e", "--muted": "#4c5361",
    "--accent": "#2a45cc", "--accent-soft": "#e8ecfc", "--amber": "#96600a", "--amber-soft": "#fbf0d6",
    "--indigo": "#1a6848", "--indigo-soft": "#e2f1ea", "--rose": "#b3302a", "--rose-soft": "#fbe9e7",
    "--mark": "#ffe45c",
}

TOKENS_CSS = ":root {\n  " + " ".join(f"{name}: {value};" for name, value in COLORS.items()) + """
  --sans: "Segoe UI", "Inter", "Helvetica Neue", "DejaVu Sans", Arial, sans-serif;
  --serif: Georgia, "Iowan Old Style", "DejaVu Serif", serif;
  --mono: "Cascadia Code", Consolas, "JetBrains Mono", "DejaVu Sans Mono", monospace;
}"""

BASE_CSS = (
    "\n*, *::before, *::after { box-sizing: border-box; }\n"
    "html, body { margin: 0; padding: 0; background: #ffffff; }\n"
    + TOKENS_CSS
    + """
.slide-frame { width: 1600px; height: 900px; position: relative; overflow: hidden; background: var(--bg);
  color: var(--ink); font-family: var(--sans); font-size: 26px; line-height: 1.35; }
.slide { position: absolute; left: 0; top: 0; width: 1600px; height: 856px; overflow: hidden; }
.slide-footer { position: absolute !important; left: 64px; right: 64px; bottom: 0 !important; height: 44px;
  display: flex !important; align-items: center; justify-content: space-between; border-top: 1px solid var(--line);
  font-size: 17px; color: var(--muted); letter-spacing: 0.01em; }
.slide h1, .slide h2, .slide h3 { margin: 0; font-weight: 700; line-height: 1.15; }
.slide h1 { font-family: var(--serif); font-size: 44px; letter-spacing: -0.01em; }
.slide h2 { font-size: 30px; }
.slide h3 { font-size: 26px; }
.slide p { margin: 0; }
.slide ul, .slide ol { margin: 0; padding-left: 1.1em; }
.slide li + li { margin-top: 0.3em; }
.slide table { border-collapse: collapse; font-size: 22px; }
.slide th, .slide td { border-bottom: 1px solid var(--line); padding: 8px 14px; text-align: left; vertical-align: top; }
.slide th { background: var(--surface); font-weight: 700; }
.slide pre, .slide code { font-family: var(--mono); }
.slide pre { margin: 0; background: #1d2126; color: #e8e6e3; border-radius: 10px; padding: 16px 20px;
  font-size: 20px; line-height: 1.45; white-space: pre-wrap; }
.slide math { font-size: 1.05em; }
.slide svg text { font-family: var(--sans); }
"""
)


@lru_cache(maxsize=2)
def engine_file(name: str) -> str:
    return (ENGINE / name).read_text(encoding="utf-8")


def styles_for(fragments: Iterable[str]) -> str:
    """The stylesheet these stored slides need."""
    return BASE_CSS + (engine_file("slides.css") if any(DRAWN in f for f in fragments) else "")


def spec_fragment(spec: dict) -> str:
    """A spec as inert HTML: what the engine reads, and what is stored if there is no drawing to store."""
    return ('<script type="application/json" id="slide-spec">'
            + json.dumps(spec, ensure_ascii=False).replace("<", "\\u003c") + "</script>")


def _footer(deck_title: str, chapter: str, index: int, total: int, label: Optional[str]) -> str:
    left = html.escape(deck_title + (f"  ·  {chapter}" if chapter else ""))
    counter = html.escape(label) if label is not None else f"{index + 1} / {total}"
    return f"<div class='slide-footer'><span>{left}</span><span>{counter}</span></div>"


def spec_page(spec: dict, *, deck_title: str, chapter: str, index: int, total: int, label: Optional[str] = None) -> str:
    """The page that is photographed: the engine draws the spec into ``.slide``."""
    return (
        "<!DOCTYPE html><html><head><meta charset='utf-8'>"
        f"<style>{engine_file('slides.css')}</style></head><body><div class='slide-frame'><div class='slide'></div>"
        f"{_footer(deck_title, chapter, index, total, label)}</div>{spec_fragment(spec)}"
        f"<script>{engine_file('slides.js')}</script></body></html>"
    )


def page_html(fragment: str, *, deck_title: str, chapter: str, index: int, total: int,
              label: Optional[str] = None) -> str:
    """A complete HTML document for one stored slide: styles, content, footer.

    ``label`` replaces the "n / N" counter, for slides that are not part of the numbered deck
    (an extra slide reads "Extra · after 5")."""
    return (
        "<!DOCTYPE html><html><head><meta charset='utf-8'>"
        f"<style>{styles_for([fragment])}</style></head><body>"
        f"<div class='slide-frame'><div class='slide'>{fragment}</div>"
        f"{_footer(deck_title, chapter, index, total, label)}"
        "</div></body></html>"
    )


_FORBIDDEN = [
    (re.compile(r"<script\b.*?</script\s*>", re.I | re.S), ""),
    (re.compile(r"<script\b[^>]*/?>", re.I), ""),
    (re.compile(r"<(iframe|object|embed|link|meta|base|form)\b.*?(</\1\s*>|/?>)", re.I | re.S), ""),
    (re.compile(r"\son[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", re.I), ""),
    (re.compile(r"((?:href|src|xlink:href)\s*=\s*)([\"'])\s*(?:javascript:|https?:|//)[^\"']*\2", re.I), r"\1\2#\2"),
    (re.compile(r"url\(\s*['\"]?\s*(?:https?:|//)[^)]*\)", re.I), "none"),
    (re.compile(r"@import[^;]*;?", re.I), ""),
]


def sanitize_fragment(fragment: str) -> str:
    """Strip fences, document wrappers and anything active or remote from an authored slide."""
    text = fragment.strip()
    fence = re.match(r"^```[a-zA-Z]*\s*\n(.*?)\n?```\s*$", text, re.S)
    if fence:
        text = fence.group(1)
    body = re.search(r"<body[^>]*>(.*)</body>", text, re.S | re.I)
    if body:
        text = body.group(1)
    text = re.sub(r"<!DOCTYPE[^>]*>|</?html[^>]*>|<head\b.*?</head>", "", text, flags=re.S | re.I)
    for pattern, replacement in _FORBIDDEN:
        text = pattern.sub(replacement, text)
    return text.strip()
