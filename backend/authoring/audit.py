"""The layout audit that runs inside each rendered slide, and its result.

It measures what a human reviewer would complain about: text outside the
canvas, content clipped by its box, diagram labels cut off by their SVG, text
overlapping text, text too small to read from the back of a room, and a canvas
that is mostly empty. It also collects the ``data-anchor`` boxes the tutor
points at, in its ``0..1000`` annotation coordinates, and the HTML the slide engine drew.

It cannot see shapes crossing text or wrong maths: the vision review covers those.
"""

from __future__ import annotations

import json
from dataclasses import dataclass

from backend.authoring.design import SLIDE_H, SLIDE_W

MIN_COVERAGE = 0.28  # share of the content area that should carry text or graphics


@dataclass
class Anchor:
    label: str
    box: tuple[int, int, int, int]  # x1, y1, x2, y2 in 0..1000 slide coordinates


AUDIT_JS = r"""
(() => {
  const W = __W__, H = __H__, MIN_COVERAGE = __MIN_COVERAGE__;
  const root = document.querySelector('.slide');
  const contentH = root.clientHeight;
  const issues = [];
  const snip = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const visible = (el) => { const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0'; };

  // every visible text run, with its on-screen box
  const runs = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.trim();
    if (!text || !node.parentElement || !visible(node.parentElement)) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      runs.push({ el: node.parentElement, text, r });
    }
  }

  // 1. text outside the content area (text already hidden by a clipping box is reported in step 2)
  const clippedBy = (el) => { for (let p = el.parentElement; p && p !== root; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return p; } return null; };
  const outside = runs.filter((run) => (run.r.left < -1 || run.r.top < -1 || run.r.right > W + 1 || run.r.bottom > contentH + 1) && !clippedBy(run.el));
  for (const run of outside.slice(0, 3)) {
    const r = run.r;
    issues.push(`text "${snip(run.text)}" runs outside the slide (x ${Math.round(r.left)}-${Math.round(r.right)}, y ${Math.round(r.top)}-${Math.round(r.bottom)}; the content area is ${W}x${contentH})`);
  }
  if (outside.length > 3) issues.push(`${outside.length - 3} more text runs are outside the slide`);
  // diagram labels cut off by their own <svg> box
  const cut = runs.filter((run) => { const svg = run.el.closest('svg'); if (!svg) return false; const b = svg.getBoundingClientRect();
    return run.r.left < b.left - 1 || run.r.right > b.right + 1 || run.r.top < b.top - 1 || run.r.bottom > b.bottom + 1; });
  for (const run of cut.slice(0, 2)) issues.push(`diagram label "${snip(run.text)}" is cut off by the edge of its <svg> (widen the viewBox or move the label inward)`);
  // 2. clipped containers
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg') || el.closest('math') || !visible(el)) continue;
    const cs = getComputedStyle(el);
    const clipsY = cs.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 3;
    const clipsX = cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 3;
    if (clipsY || clipsX) issues.push(`content is cut off inside <${el.tagName.toLowerCase()}> starting "${snip(el.innerText)}" (needs ${el.scrollWidth}x${el.scrollHeight}px, has ${el.clientWidth}x${el.clientHeight}px)`);
  }
  if (root.scrollHeight > contentH + 3) issues.push(`the slide content is ${root.scrollHeight - contentH}px taller than the ${contentH}px content area`);
  // 3. overlapping text runs from different elements
  let overlaps = 0;
  for (let i = 0; i < runs.length && overlaps < 4; i++) {
    for (let j = i + 1; j < runs.length && overlaps < 4; j++) {
      const a = runs[i], b = runs[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const math = a.el.closest('math');
      if (math && math === b.el.closest('math')) continue;  // accents, limits and scripts stack by design
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.top);
      if (w <= 2 || h <= 2) continue;
      const smaller = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (w * h > 0.2 * smaller) { overlaps++; issues.push(`text "${snip(a.text)}" overlaps "${snip(b.text)}"`); }
    }
  }
  // 4. text too small to read on a projected slide
  // (sub- and superscripts in formulas are smaller by design, so math gets a lower floor)
  const small = runs.filter((run) => run.r.height < (run.el.closest('math') ? 12 : 17) && run.text.length > 2);
  if (small.length) issues.push(`${small.length} text run(s) are too small to read, e.g. "${snip(small[0].text)}" (${Math.round(small[0].r.height)}px tall; keep text at least 18px)`);
  // 5. coverage: share of a coarse grid touched by text or graphics
  const cols = 32, rows = 17, cw = W / cols, ch = contentH / rows, grid = new Uint8Array(cols * rows);
  const mark = (r, pad) => {
    const x1 = Math.max(0, Math.floor((r.left - pad) / cw)), x2 = Math.min(cols - 1, Math.floor((r.right + pad) / cw));
    const y1 = Math.max(0, Math.floor((r.top - pad) / ch)), y2 = Math.min(rows - 1, Math.floor((r.bottom + pad) / ch));
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) grid[y * cols + x] = 1;
  };
  for (const run of runs) mark(run.r, 10);
  for (const el of root.querySelectorAll('svg, img, canvas, table, pre, math')) {
    if (el.parentElement && el.parentElement.closest('svg')) continue;
    if (visible(el)) mark(el.getBoundingClientRect(), 0);
  }
  const coverage = grid.reduce((a, b) => a + b, 0) / grid.length;
  // The slide engine composes its own space, so emptiness is only a defect of hand-written pages.
  if (!window.slide && coverage < MIN_COVERAGE) issues.push(`the slide is too sparse: only ${Math.round(coverage * 100)}% of the canvas carries content; enlarge the visual or add substance so it fills ${Math.round(MIN_COVERAGE * 100 + 20)}%+ of the space`);

  // anchors the tutor can point at (data-anchor="label"), in 0..1000 slide coordinates
  const anchors = [];
  for (const el of document.querySelectorAll('[data-anchor]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    anchors.push({ label: el.getAttribute('data-anchor').slice(0, 60),
      box: [r.left, r.top, r.right, r.bottom].map((v, k) => Math.max(0, Math.min(1000, Math.round(v / (k % 2 ? H : W) * 1000)))) });
  }
  const drawn = root.classList.contains('s-host') ? new XMLSerializer().serializeToString(root) : '';
  return JSON.stringify({ issues: issues.slice(0, 12), coverage, anchors, text: root.innerText, html: drawn });
})()
""".replace("__W__", str(SLIDE_W)).replace("__H__", str(SLIDE_H)).replace("__MIN_COVERAGE__", str(MIN_COVERAGE))


def parse_audit(raw: str) -> tuple[list[str], float, list[Anchor], str, str]:
    data = json.loads(raw)
    anchors = [Anchor(a["label"], tuple(a["box"])) for a in data.get("anchors", [])]  # type: ignore[arg-type]
    return list(data.get("issues", [])), float(data.get("coverage", 0.0)), anchors, data.get("text", ""), data.get("html", "")
