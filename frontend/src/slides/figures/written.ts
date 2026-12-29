// Figures made of words, numbers and formulas: tables, matrices, an annotated equation, a worked calculation,
// two sides, code, a list of points.

import { show } from "../formula";
import { type Board, SERIES, spread, tone, wash } from "../board";
import { fillTex, maths, plain, rich } from "../rich";
import type { CodeFigure, EquationFigure, GridFigure, PointsFigure, Rich, StepsFigure, TableFigure, VersusFigure } from "../types";

const el = (tag: string, className = "", ...children: (Node | string)[]) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
};

export function table(b: Board, f: TableFigure): void {
  const v = b.values;
  const numeric = f.cols.map((_, c) => c > 0 && f.rows.every((row) => /^[\s$€£~≈+−-]*[\d<∞–]/.test(plain(row[c] ?? "", v)) && plain(row[c] ?? "", v).length < 16));
  const out = el("table", "s-table");
  const head = out.appendChild(el("thead")).appendChild(el("tr"));
  f.cols.forEach((c, i) => {
    const th = head.appendChild(el("th", `${numeric[i] ? "num " : ""}${i === f.focus_col ? "focus" : ""}`, rich(c, v)));
    th.setAttribute("data-anchor", plain(c, v) || `column ${i + 1}`);
  });
  const body = out.appendChild(el("tbody"));
  b.next();
  f.rows.forEach((row, ri) => {
    b.next();
    const tr = body.appendChild(el("tr", ri === f.focus_row ? "focus" : ""));
    f.cols.forEach((_, i) => tr.appendChild(el(i === 0 ? "th" : "td", `${numeric[i] ? "num " : ""}${i === f.focus_col ? "focus" : ""}`, rich(row[i] ?? "", v))));
    b.turn(tr, `row: ${plain(row[0] ?? "", v)}`);
  });
  const long = f.rows.some((row) => row.some((c) => plain(c, v).length > 46));
  for (const size of [29, 27, 25, 23, 21]) {
    out.style.fontSize = `${size}px`;
    out.style.setProperty("--pad", `${Math.min(22, Math.max(9, size - (long ? 13 : 9)))}px`);
    if (!out.isConnected) b.block(out, { x: 0, y: 0, w: b.w });
    if (out.offsetHeight <= b.h) break;
  }
  b.used = out.offsetHeight;
}

export function grid(b: Board, f: GridFigure): void {
  const R = f.cells.length, C = Math.max(...f.cells.map((r) => r.length));
  const isNumber = (c: number | string) => typeof c === "number" || /^[\d(.a-z][\w\s.+*/^(),-]*$/i.test(c) && (() => { try { return Number.isFinite(b.num(c)); } catch { return false; } })();
  const value = f.cells.map((row) => row.map((c) => (isNumber(c) ? b.num(c) : NaN)));
  const text = f.cells.map((row, i) => row.map((c, k) => (Number.isFinite(value[i][k]) ? show(value[i][k], f.format) : String(c))));
  const nums = value.flat().filter(Number.isFinite), lo = Math.min(0, ...nums), hi = Math.max(...nums, lo + 1e-9);
  const rowW = f.rows ? Math.min(260, Math.max(...f.rows.map((t) => b.measure(t, { size: 26, weight: 600, max: 250 }).w))) + 20 : 0;
  const colH = f.cols ? Math.max(...f.cols.map((t) => b.measure(t, { size: 26, weight: 600, max: 170, h: "middle", line: 1.15 }).h)) + 16 : 0;
  const titleH = f.col_title ? 40 : 0, titleW = f.row_title ? 44 : 0;
  const cellNeed = Math.max(...text.flat().map((t) => b.measure(t, { size: 29, max: 300 }).w)) + 30;
  const cw = Math.min(190, Math.max(cellNeed, Math.min(130, (b.w - rowW - titleW) / C)), (b.w - rowW - titleW) / C);
  const ch = Math.min(94, Math.max(56, cw * 0.62), (b.h - colH - titleH) / R);
  const left = titleW + rowW + (b.w - titleW - rowW - cw * C) * 0.42, top = titleH + colH;
  if (f.col_title) b.label(f.col_title, left + (cw * C) / 2, 0, { size: 24, tone: "muted", h: "middle", v: "top", max: cw * C + 100 });
  if (f.row_title) {
    const t = b.label(f.row_title, left - rowW - titleW / 2 - 4, top + (ch * R) / 2, { size: 24, tone: "muted", h: "middle", max: ch * R + 60, hold: false });
    t.el.style.rotate = "-90deg";
  }
  f.cols?.forEach((c, i) => b.label(c, left + cw * (i + 0.5), top - 10, { size: 26, weight: 600, h: "middle", v: "bottom", max: cw - 6, line: 1.15, part: `column ${plain(c, b.values)}` }));
  f.cells.forEach((row, i) => {
    b.next();
    if (f.rows?.[i]) b.label(f.rows[i], left - 16, top + ch * (i + 0.5), { size: 26, weight: 600, h: "right", align: "right", max: rowW - 16, part: `row ${plain(f.rows[i], b.values)}` });
    row.forEach((_, k) => {
      const n = value[i][k], share = Number.isFinite(n) && f.heat !== false ? (n - lo) / (hi - lo) : 0;
      const cell = { x: left + cw * k + 2, y: top + ch * i + 2, w: cw - 4, h: ch - 4 };
      const blank = !Number.isFinite(n);
      b.rect(cell, { fill: blank ? "var(--s-faint)" : `color-mix(in oklab, var(--s-blue) ${Math.round(share * 88 + 5)}%, var(--s-paper))`, radius: 6 });
      const label = b.label(text[i][k], cell.x + cell.w / 2, cell.y + cell.h / 2, { size: 29, weight: share > 0.5 ? 650 : 500, h: "middle", max: cw, tone: blank ? "muted" : "ink" });
      if (share > 0.5) label.el.style.color = "var(--s-paper)";
    });
  });
  for (const [i, k] of f.focus ?? []) if (i < R && k < C) {
    b.next();
    b.rect({ x: left + cw * k - 1, y: top + ch * i - 1, w: cw + 2, h: ch + 2 }, { stroke: tone("red"), width: 4.5, radius: 9, draw: true });
  }
  b.used = top + ch * R;
}

/** Chrome keeps the width a formula had before its size changed, until it is laid out from nothing. */
function relaid(node: HTMLElement): void {
  node.style.display = "none";
  void node.offsetWidth;
  node.style.display = "";
}

/** One formula, large, with what each part means written under it. */
export function equation(b: Board, f: EquationFigure): void {
  const row = el("div", "s-equation");
  const spans = f.parts.map((p, i) => {
    const node = maths(fillTex(p.tex, b.values), true);
    if (p.tone || p.note) node.style.color = tone(p.tone ?? (p.note ? SERIES[f.parts.slice(0, i).filter((q) => q.note && !q.tone).length % 5] : "ink"));
    row.appendChild(node);
    return node;
  });
  b.next();
  let size = 84;
  for (; size > 34; size -= 4) {
    row.style.fontSize = `${size}px`;
    if (!row.isConnected) b.block(row, { x: 0, y: 0, w: b.w });
    relaid(row);
    if (row.scrollWidth <= b.w + 1) break; // b.w may be a fraction, and scrollWidth is rounded
  }
  const noted = f.parts.map((p, i) => ({ ...p, node: spans[i], tone: p.tone ?? SERIES[f.parts.slice(0, i).filter((q) => q.note && !q.tone).length % 5] })).filter((p) => p.note);
  const h = row.offsetHeight;
  if (!noted.length) {
    b.used = h;
    return;
  }
  const max = Math.min(330, Math.max(190, (b.w - 40 * (noted.length - 1)) / noted.length));
  const style = { size: 27, max, line: 1.28, h: "middle" as const };
  const mid = noted.map((p) => p.node.offsetLeft + p.node.offsetWidth / 2);
  const x = spread(noted.map((p, i) => ({ at: mid[i], size: b.measure(p.note!, style).w })), 0, b.w, 36);
  const under = h + 14, notesY = under + 74;
  noted.forEach((p, i) => {
    const half = Math.max(14, p.node.offsetWidth / 2 - 6);
    b.next(2);
    b.path(`M${mid[i] - half} ${under - 9}q0 9 9 9H${mid[i] - 9}q9 0 9 11q0 -11 9 -11H${mid[i] + half - 9}q9 0 9 -9`, { stroke: tone(p.tone), width: 3, draw: true });
    b.path(`M${mid[i]} ${under + 14}C${mid[i]} ${under + 44} ${x[i]} ${under + 34} ${x[i]} ${notesY - 8}`, { stroke: tone(p.tone), width: 2.5, draw: true });
    const note = b.label(p.note!, x[i], notesY, { ...style, tone: p.tone, weight: 550, v: "top", part: plain(p.note!, b.values).slice(0, 48) });
    b.used = Math.max(i ? b.used : 0, note.y + note.h);
  });
}

/** A calculation worked line by line. */
export function steps(b: Board, f: StepsFigure): void {
  const v = b.values, list = el("div", "s-steps");
  f.steps.forEach((s, i) => {
    b.next(2);
    const line = list.appendChild(el("div", `s-step${i === f.steps.length - 1 ? " last" : ""}`));
    line.appendChild(el("div", "say", rich(s.say, v)));
    const sum = line.appendChild(el("div", "sum"));
    if (s.tex) sum.appendChild(maths(fillTex(s.tex, v), true));
    line.appendChild(el("div", "out")).appendChild(el("span", "", rich(s.out ?? "", v)));
    b.turn(line, plain(s.say, v).slice(0, 48));
  });
  for (const size of [31, 29, 27, 25, 23]) {
    list.style.fontSize = `${size}px`;
    if (!list.isConnected) b.block(list, { x: 0, y: 0, w: b.w });
    list.style.setProperty("--pad", "0px");
    relaid(list);
    const spare = (b.h - list.offsetHeight) / f.steps.length / 2;
    list.style.setProperty("--pad", `${Math.max(8, Math.min(26, spare))}px`);
    if (list.offsetHeight <= b.h && list.scrollWidth <= b.w + 1) break;
  }
  b.used = list.offsetHeight;
}

/** Two sides of something; or a tempting belief, crossed out, against what is true. */
export function versus(b: Board, f: VersusFigure): void {
  const gap = 96, w = (b.w - gap) / 2;
  let low = 0;
  [f.left, f.right].forEach((side, i) => {
    const x = i * (w + gap), t = side.tone ?? (f.myth ? (i ? "green" : "red") : i ? "amber" : "blue");
    b.next();
    const head = b.label(side.title, x, 0, { size: 40, weight: 600, serif: true, tone: t, max: w, line: 1.18, v: "top", part: plain(side.title, b.values).slice(0, 48) });
    b.line(x, head.h + 16, x + w, head.h + 16, { stroke: tone(t), width: 3, draw: true });
    let y = head.h + 40;
    for (const line of side.lines) {
      b.next();
      y += b.label(line, x, y, { size: 30, v: "top", max: w, line: 1.38 }).h + 20;
    }
    low = Math.max(low, y - 20);
    if (f.myth && i === 0) {
      b.next();
      // Struck out by hand, one stroke for each line of the title.
      const words = document.createRange();
      words.selectNodeContents(head.el);
      const from = b.el.getBoundingClientRect(), k = from.width / b.w || 1;
      const ends = new Map<number, number>();
      for (const box of words.getClientRects()) {
        const ly = Math.round((box.top + box.height * 0.56 - from.top) / k);
        ends.set(ly, Math.max(ends.get(ly) ?? 0, (box.right - from.left) / k));
      }
      for (const [ly, end] of ends) {
        const wide = end - x;
        b.path(`M${x - 6} ${ly + 3}C${x + wide * 0.3} ${ly - 5} ${x + wide * 0.6} ${ly + 6} ${end + 8} ${ly - 4}`, { stroke: tone("red"), width: 4, draw: true, opacity: 0.85 });
      }
    }
  });
  b.line(w + gap / 2, 4, w + gap / 2, low, { stroke: "var(--s-line)", width: 2, still: true });
  b.used = low;
}

export function code(b: Board, f: CodeFigure): void {
  const lines = f.code.replace(/\s+$/, "").replace(/\t/g, "    ").split("\n");
  const notes = f.notes ?? [], noteW = notes.length ? Math.min(400, b.w * 0.3) : 0, w = b.w - (noteW ? noteW + 48 : 0);
  const longest = Math.max(...lines.map((l) => l.length));
  const size = Math.max(19, Math.min(29, (w - 70) / (longest * 0.602), (b.h - 48) / (lines.length * 1.55)));
  const pitch = size * 1.55, pad = 24, h = lines.length * pitch + pad * 2;
  b.rect({ x: 0, y: 0, w, h }, { fill: "var(--s-faint)", radius: 14, still: true });
  notes.forEach((n, i) => {
    const t = n.tone ?? SERIES[i % SERIES.length], from = Math.max(1, n.line) - 1, to = Math.min(lines.length, n.to ?? n.line);
    b.next(2);
    b.rect({ x: 10, y: pad + from * pitch, w: w - 20, h: (to - from) * pitch }, { fill: wash(t), radius: 7 });
  });
  const block = el("pre", "s-code");
  for (const l of lines) block.appendChild(el("span", "", ink(l), "\n"));
  block.style.fontSize = `${size}px`;
  block.style.lineHeight = `${pitch}px`;
  b.block(block, { x: 32, y: pad, w: w - 40 }, "the code");
  const sizes = notes.map((n) => b.measure(n.text, { size: 26, max: noteW, line: 1.3 }).h);
  const at = notes.map((n) => pad + ((Math.max(1, n.line) - 1 + Math.min(lines.length, n.to ?? n.line)) / 2) * pitch);
  const y = spread(at.map((a, i) => ({ at: a, size: sizes[i] })), 0, Math.max(h, sizes.reduce((x, s) => x + s + 16, 0)), 16);
  notes.forEach((n, i) => {
    const t = n.tone ?? SERIES[i % SERIES.length];
    b.next();
    b.path(`M${w + 6} ${at[i]}C${w + 26} ${at[i]} ${w + 20} ${y[i]} ${w + 40} ${y[i]}`, { stroke: tone(t), width: 3, draw: true });
    b.label(n.text, w + 48, y[i], { size: 26, max: noteW, line: 1.3, tone: t, weight: 550, part: plain(n.text, b.values).slice(0, 48) });
  });
  b.used = Math.max(h, ...y.map((v, i) => v + sizes[i] / 2));
}

/** Comments and strings step back; nothing else needs colour at this size. */
function ink(line: string): Node {
  const out = document.createDocumentFragment();
  const pattern = /(#.*|\/\/\s*[A-Za-z].*|--\s+[A-Za-z].*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
  let at = 0;
  for (const m of line.matchAll(pattern)) {
    out.append(line.slice(at, m.index), el("i", m[1] ? "note" : "text", m[0]));
    at = m.index + m[0].length;
  }
  out.append(line.slice(at));
  return out;
}

export function points(b: Board, f: PointsFigure): void {
  const v = b.values, n = f.items.length;
  const list = el(f.numbered ? "ol" : "ul", `s-points${n > 4 || (n === 4 && f.items.some((i) => i.text)) ? " two" : ""}`);
  f.items.forEach((item: { title: Rich; text?: Rich }) => {
    b.next(2);
    const li = list.appendChild(el("li"));
    li.appendChild(el("b", "", rich(item.title, v)));
    if (item.text) li.appendChild(el("p", "", rich(item.text, v)));
    b.turn(li, plain(item.title, v).slice(0, 48));
  });
  for (const size of [38, 35, 32, 29, 26]) {
    list.style.fontSize = `${size}px`;
    if (!list.isConnected) b.block(list, { x: 0, y: 0, w: b.w });
    if (list.offsetHeight <= b.h) break;
  }
  b.used = list.offsetHeight;
}
