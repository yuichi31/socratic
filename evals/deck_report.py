"""Turns the suite's results into the human-readable report: a markdown table and an HTML gallery.

Pure string building over the result rows that ``scripts/deck_eval.py`` produces
(and writes to ``report.json``). Nothing here touches the disk or a model.
"""

from __future__ import annotations

import html
from typing import Mapping, Sequence

SECONDS_PER_MINUTE = 60


def _percent(rate: object) -> str:
    return f"{round(float(rate or 0.0) * 100)}%"


def _money(cost: object, unpriced: int) -> str:
    text = "n/a" if cost is None else f"{float(cost):.4f}"
    return f"{text} (+{unpriced} unpriced)" if unpriced else text


def markdown_table(results: Sequence[Mapping]) -> str:
    header = ("| Topic | Length | Slides | Score | Clean first | Clean final | Repaired | Fresh | Fallbacks "
              "| Computed | Minutes | $ |")
    rule = "|" + "|".join(["---"] * 12) + "|"
    rows = [header, rule]
    for r in results:
        if r.get("error") is not None:
            rows.append(f"| {r['id']} | {r['length']} | failed | - | - | - | - | - | - | - | "
                        f"{float(r.get('seconds') or 0) / SECONDS_PER_MINUTE:.1f} | "
                        f"{_money(r.get('cost_usd'), int(r.get('unpriced_calls') or 0))} |")
            continue
        q = r["quality"]
        rows.append(
            f"| {r['id']} | {r['length']} | {q['slides']} | {r['score']:.1f} | "
            f"{_percent(q['clean_first_pass_rate'])} | {_percent(q['clean_final_rate'])} | {q['repaired']} | "
            f"{q['fresh_attempts']} | {q['fallbacks']} | {q['computed']} | "
            f"{float(r['seconds']) / SECONDS_PER_MINUTE:.1f} | "
            f"{_money(r.get('cost_usd'), int(r.get('unpriced_calls') or 0))} |"
        )
    return "\n".join(rows)


def report_markdown(results: Sequence[Mapping], summary: Mapping, *, stamp: str, profile: str = "") -> str:
    lines = [
        f"# Lecture quality suite: {stamp}",
        "",
    ] + ([f"{profile}", ""] if profile else []) + [
        f"Topics: {summary['topics']} (scored {summary['scored']}, failed {summary['failed']}). "
        f"Mean score {summary['mean_score']}, lowest {summary['min_score']}.",
        f"Totals: {summary['slides']} slides, {summary['fallbacks']} fallbacks, {summary['repaired']} repaired, "
        f"{summary['fresh_attempts']} fresh attempts, {summary['seconds'] / SECONDS_PER_MINUTE:.1f} minutes, "
        f"${summary['cost_usd']:.4f}" + (f" (+{summary['unpriced_calls']} unpriced calls)" if summary["unpriced_calls"]
                                          else "") + ".",
        "",
        markdown_table(results),
        "",
    ]
    failures = [r for r in results if r.get("error") is not None]
    if failures:
        lines += ["## Failed topics", ""] + [f"- {r['id']}: {r['error']}" for r in failures] + [""]
    if summary["worst"]:
        lines += ["## Worst topics", ""] + [
            f"- {w['id']}: {'failed' if w['score'] is None else w['score']}" for w in summary["worst"]
        ] + [""]
    return "\n".join(lines)


_GALLERY_STYLE = (
    "body{font-family:system-ui,sans-serif;margin:24px;background:#f6f6f4;color:#1d1d1b}"
    "h2{margin-top:40px}.meta{color:#555;font-size:14px}"
    ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}"
    "figure{margin:0;background:#fff;padding:8px;border:1px solid #ddd;border-radius:6px}"
    "figure img{width:100%;height:auto;display:block}"
    "figcaption{font-size:13px;margin-top:6px}.flag{color:#a33;font-weight:600}"
)


def gallery_html(results: Sequence[Mapping], *, stamp: str) -> str:
    """One section per topic; image links are relative to the run folder, so the page works offline."""
    sections = []
    for r in results:
        head = f"<h2>{html.escape(r['id'])} <span class='meta'>{html.escape(r['length'])}, {html.escape(r['depth'])}"
        if r.get("error") is not None:
            sections.append(f"{head}</span></h2><p class='flag'>failed: {html.escape(str(r['error']))}</p>")
            continue
        head += f", score {r['score']:.1f}</span></h2>"
        figures = []
        for row in r.get("slide_rows", []):
            flags = []
            if row.get("fallback"):
                flags.append("fallback")
            if row.get("problems"):
                flags.append("problems: " + "; ".join(row["problems"]))
            flag_html = f"<span class='flag'>{html.escape(' | '.join(flags))}</span><br>" if flags else ""
            figures.append(
                f"<figure><img src='{html.escape(row['file'])}' alt='slide {row['number']}'>"
                f"<figcaption>{row['number']:02d}. {html.escape(row['role'])}: "
                f"{html.escape(row['headline'])}<br>{flag_html}</figcaption></figure>"
            )
        sections.append(f"{head}<div class='grid'>{''.join(figures)}</div>")
    return (
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>Lecture quality suite {html.escape(stamp)}</title><style>{_GALLERY_STYLE}</style></head><body>"
        f"<h1>Lecture quality suite <span class='meta'>{html.escape(stamp)}</span></h1>"
        + "".join(sections) + "</body></html>"
    )
