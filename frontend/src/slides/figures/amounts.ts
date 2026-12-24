// Figures about how much: bars, dots, one big number.

import { show } from "../formula";
import { type Board, SERIES, tone } from "../board";
import { plain } from "../rich";
import type { BarsFigure, DotsFigure, NumberFigure } from "../types";

export function bars(b: Board, f: BarsFigure): void {
  const rows = f.bars.map((row) => {
    const parts = row.parts?.map((p, i) => ({ ...p, v: b.num(p.value), tone: p.tone ?? SERIES[i % SERIES.length] }));
    const total = parts ? parts.reduce((s, p) => s + p.v, 0) : b.num(row.value ?? 0);
    return { ...row, parts, total };
  });
  const most = Math.max(f.max !== undefined ? b.num(f.max) : 0, ...rows.map((x) => x.total), f.rule ? b.num(f.rule.value) : 0) || 1;
  const nameW = Math.min(b.w * 0.34, Math.max(...rows.map((x) => b.measure(x.label, { size: 28, weight: 600, max: b.w * 0.34 }).w))) + 26;
  const valueStyle = { size: 30, weight: 650 };
  const valueW = Math.max(...rows.map((x) => b.measure(show(x.total, f.format), valueStyle).w)) + 18;
  const track = b.w - nameW - valueW;
  const hasParts = rows.some((x) => x.parts?.some((p) => p.label)), extra = (f.rule?.label ? 40 : 0) + (hasParts ? 44 : 0);
  const few = rows.length <= 3;
  const pitch = Math.min(few ? 168 : 118, (b.h - extra) / rows.length), thick = Math.min(few ? 78 : 56, pitch * (rows.some((x) => x.note) ? 0.44 : 0.52));
  const top = extra;
  if (hasParts) {
    // The key: named once, over the first bar's own parts where they fit, otherwise in a row.
    const first = rows.find((x) => x.parts)!;
    let x = nameW;
    for (const p of first.parts!) if (p.label) {
      b.rect({ x, y: 7, w: 20, h: 20 }, { fill: tone(p.tone), radius: 4 });
      x += 30 + b.label(p.label, x + 30, 17, { size: 24, weight: 600, tone: p.tone }).w + 36;
    }
  }
  rows.forEach((row, i) => {
    const y = top + pitch * i + pitch / 2 - (row.note ? 12 : 0);
    const name = plain(row.label, b.values);
    b.next();
    b.label(row.label, nameW - 26, y, { size: 28, weight: 600, h: "right", align: "right", max: nameW - 26, line: 1.15, part: name });
    b.rect({ x: nameW, y: y - thick / 2, w: track, h: thick }, { fill: "var(--s-faint)", radius: 6, still: true });
    let x = nameW;
    for (const p of row.parts ?? [{ v: row.total, tone: row.tone ?? "blue" }]) {
      const w = Math.max(p.v > 0 ? 3 : 0, (p.v / most) * track);
      b.rect({ x, y: y - thick / 2, w, h: thick }, { fill: tone(p.tone), radius: Math.min(6, w / 2) }).classList.add("b-grow");
      x += w;
    }
    const v = b.label(show(row.total, f.format), x + 16, y, { ...valueStyle, tone: row.tone && row.tone !== "grey" ? row.tone : "ink", part: `${name} value` });
    if (row.note) b.label(row.note, nameW, y + thick / 2 + 7, { size: 23, tone: "muted", v: "top", max: track });
    b.taken.push(v);
  });
  if (f.rule) {
    const x = nameW + (b.num(f.rule.value) / most) * track;
    b.next();
    b.line(x, top - 2, x, top + pitch * rows.length, { stroke: "var(--s-ink)", width: 2.5, dash: "3 8" });
    if (f.rule.label) b.label(f.rule.label, Math.max(nameW + 60, Math.min(b.w - 90, x)), top - 8, { size: 23, weight: 600, h: "middle", v: "bottom" });
  }
  b.used = top + pitch * rows.length;
}

const MAX_DOTS = 1000;

/** A crowd, one dot each: what a percentage looks like as people. */
export function dots(b: Board, f: DotsFigure): void {
  const groups = f.groups.map((g, i) => ({ ...g, n: Math.max(0, b.num(g.count)), tone: g.tone ?? SERIES[i % SERIES.length] }));
  const all = groups.reduce((s, g) => s + g.n, 0) || 1;
  const each = Math.max(1, Math.ceil(all / MAX_DOTS / 10 ** Math.floor(Math.log10(Math.max(1, all / MAX_DOTS)))) * 10 ** Math.floor(Math.log10(Math.max(1, all / MAX_DOTS))));
  const total = Math.max(1, Math.round(all / each));
  const keyW = Math.max(150, ...groups.map((g) => b.measure(g.label, { size: 26, max: b.w * 0.34 }).w + 6)), area = b.w - keyW - 48, h = b.h - (each > 1 ? 34 : 0);
  let size = 60;
  while (size > 4 && Math.floor(area / size) * Math.floor(h / size) < total) size -= 0.5;
  let rowsN = Math.floor(h / size), cols = Math.ceil(total / rowsN);
  const few = total <= 40; // few enough to be counted: whole rows of five or ten, read like a line of text
  if (few) {
    const fits = (c: number) => Math.min(area / c, h / Math.ceil(total / c), 104);
    const worth = (c: number) => fits(c) * (total % c ? 0.75 : 1) * (c === 5 || c === 10 ? 1.2 : 1) * (c < total / c ? 0.6 : 1);
    cols = Array.from({ length: total }, (_, i) => i + 1).reduce((best, c) => (worth(c) > worth(best) ? c : best), 1);
    rowsN = Math.ceil(total / cols);
    size = fits(cols);
  }
  const height = Math.min(h, rowsN * size), radius = size * 0.36;
  let at = 0, end = 0;
  const heads: { y: number }[] = [];
  groups.forEach((g, gi) => {
    end += g.n / each;
    const stop = gi === groups.length - 1 ? total : Math.round(end);
    b.next();
    // One path per group: a thousand circles as elements would be slow to move with a slider.
    let d = "";
    for (; at < stop; at++) {
      const [col, row] = few ? [at % cols, Math.floor(at / cols)] : [Math.floor(at / rowsN), at % rowsN];
      const x = col * size + size / 2, y = row * size + size / 2;
      d += `M${(x - radius).toFixed(1)} ${y.toFixed(1)}a${radius.toFixed(1)} ${radius.toFixed(1)} 0 1 0 ${(radius * 2).toFixed(1)} 0a${radius.toFixed(1)} ${radius.toFixed(1)} 0 1 0 ${(-radius * 2).toFixed(1)} 0`;
    }
    if (d) b.path(d, { fill: g.tone === "grey" ? "var(--s-dot)" : tone(g.tone), part: plain(g.label, b.values) });
    heads.push({ y: 0 });
  });
  const keyX = Math.min(b.w - keyW, cols * size + 48);
  const blocks = groups.map((g) => b.measure(g.label, { size: 26, max: keyW }).h + 52);
  const gap = Math.min(34, (height - blocks.reduce((x, y) => x + y, 0)) / Math.max(1, groups.length - 1));
  let y = Math.max(0, (height - blocks.reduce((x, z) => x + z, 0) - gap * (groups.length - 1)) / 2);
  groups.forEach((g, i) => {
    b.next();
    b.label(show(g.n, "0"), keyX, y, { size: 42, weight: 600, serif: true, tone: g.tone === "grey" ? "muted" : g.tone, v: "top", line: 1.1 });
    b.label(g.label, keyX, y + 48, { size: 26, v: "top", max: keyW, line: 1.25 });
    y += blocks[i] + Math.max(8, gap);
  });
  if (each > 1) b.label(`Each dot is ${show(each, "0")}`, 0, height + 10, { size: 23, tone: "muted", v: "top" });
  b.used = height + (each > 1 ? 40 : 0);
}

export function number(b: Board, f: NumberFigure): void {
  let y = 0;
  if (f.before) y += b.label(f.before, 0, y, { size: 30, tone: "muted", v: "top", max: b.w }).h + 6;
  b.next();
  let size = 210;
  while (size > 90 && b.measure(f.value, { size, serif: true, weight: 500, max: 4000, line: 1.05 }).w > b.w) size -= 10;
  y += b.label(f.value, -6, y, { size, serif: true, weight: 500, tone: "blue", v: "top", max: b.w + 20, line: 1.05, part: "the number" }).h + 14;
  b.next();
  if (f.caption) y += b.label(f.caption, 0, y, { size: 32, v: "top", max: Math.min(b.w, 860), line: 1.3 }).h;
  b.used = y;
}
