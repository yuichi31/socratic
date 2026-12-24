// Things in a row: a timeline, the route through a lecture, a strip of cells (tokens, array slots, memory).

import { type Board, r, smooth, tone, wash } from "../board";
import { plain } from "../rich";
import type { CellsFigure, RouteFigure, TimelineFigure } from "../types";

export function timeline(b: Board, f: TimelineFigure): void {
  const n = f.events.length, col = b.w / n;
  const both = n > 4; // alternate above and below when there are many
  const max = (both ? col * 1.8 : col) - 34;
  const body = f.events.map((e) => b.measure(e.title, { size: 28, weight: 650, max, line: 1.2 }).h + (e.text ? b.measure(e.text, { size: 24, max, line: 1.35 }).h + 8 : 0));
  const over = both ? Math.max(...body.filter((_, i) => i % 2 === 1)) + 80 : 56;
  const y = over;
  b.line(0, y, b.w, y, { stroke: "var(--s-rule)", width: 3, draw: true });
  let low = y;
  const lastW = b.measure(f.events[n - 1].title, { size: 28, weight: 650, max }).w;
  f.events.forEach((e, i) => {
    const x = both ? ((b.w - lastW - 10) / (n - 1)) * i + 4 : col * i + 10, up = both && i % 2 === 1, t = e.tone ?? "blue";
    b.next();
    b.circle(x + 6, y, 11, { fill: tone(t), stroke: "var(--s-paper)", width: 5 });
    if (up) {
      b.line(x + 6, y - 18, x + 6, y - 40, { stroke: "var(--s-line)", width: 2 });
      b.label(e.at, x + 28, y - 24, { size: 27, weight: 650, serif: true, tone: t });
      const text = e.text ? b.label(e.text, x, y - 50, { size: 24, tone: "muted", max, line: 1.35, v: "bottom" }).h + 6 : 0;
      b.label(e.title, x, y - 50 - text, { size: 28, weight: 650, max, line: 1.2, v: "bottom", part: plain(e.title, b.values) });
    } else {
      b.label(e.at, x + (both ? 28 : -4), y + (both ? 24 : -34), { size: both ? 27 : 30, weight: 600, serif: true, tone: t, max });
      const from = y + (both ? 46 : 28);
      const head = b.label(e.title, x - (both ? 0 : 4), from, { size: 28, weight: 650, max, line: 1.2, v: "top", part: plain(e.title, b.values) });
      const text = e.text ? b.label(e.text, x - (both ? 0 : 4), from + head.h + 8, { size: 24, tone: "muted", max, line: 1.35, v: "top" }) : head;
      low = Math.max(low, text.y + text.h);
    }
  });
  b.used = low;
}

/** The lecture as a path: where it goes, and where we are on it. */
export function route(b: Board, f: RouteFigure): void {
  const n = f.stops.length, col = b.w / n, max = col - 44;
  const sway = n > 2 ? 52 : 26, y0 = 70;
  const at = f.stops.map((_, i) => ({ x: col * i + 30, y: y0 + (i % 2 ? sway : 0) }));
  const trail = [...at, { x: b.w, y: y0 + (n % 2 ? sway : 0) }];
  const here = f.here ?? -1;
  b.path(smooth(trail), { stroke: "var(--s-line)", width: 7, still: true });
  if (here > 0) b.path(smooth(trail.slice(0, here + 1)), { stroke: tone("blue"), width: 7, draw: true });
  let low = 0;
  f.stops.forEach((s, i) => {
    const p = at[i], past = i < here, now = i === here || here < 0;
    b.next();
    b.circle(p.x, p.y, 25, { fill: now || past ? tone("blue") : "var(--s-paper)", stroke: now || past ? "var(--s-paper)" : "var(--s-rule)", width: now || past ? 6 : 3 });
    b.label(String(i + 1), p.x, p.y, { size: 26, weight: 650, h: "middle", tone: now || past ? undefined : "muted" }).el.style.color = now || past ? "var(--s-paper)" : "";
    const top = y0 + sway + 54;
    b.line(p.x, p.y + 32, p.x, top - 6, { stroke: "var(--s-line)", width: 2 });
    const head = b.label(s.title, p.x - 25, top, { size: 31, weight: 600, serif: true, max, line: 1.2, v: "top", tone: here >= 0 && !now ? "muted" : "ink", part: plain(s.title, b.values) });
    const text = s.text ? b.label(s.text, p.x - 25, top + head.h + 10, { size: 25, tone: "muted", max, line: 1.35, v: "top" }) : head;
    low = Math.max(low, text.y + text.h);
  });
  b.used = low;
}

/** A point on the arc drawn from one cell to another. */
const arc = (x1: number, x2: number, top: number, up: number, k: number) => {
  const u = 1 - k, lift = 3 * u * k; // both control points stand 1.3 * up above the ends
  return { x: u * u * u * x1 + 3 * u * u * k * x1 + 3 * u * k * k * x2 + k * k * k * x2, y: top - 4 - lift * up * 1.3 };
};

export function cells(b: Board, f: CellsFigure): void {
  const n = f.cells.length;
  const need = Math.max(...f.cells.map((c) => b.measure(c.label, { size: 30, weight: 600, max: 400 }).w)) + 30;
  const w = Math.min(Math.max(need, 74), 190, b.w / n), h = Math.min(92, Math.max(70, w * 0.72));
  const left = (b.w - w * n) / 2;
  const arcs = (f.arcs ?? []).filter((a) => a.from !== a.to && a.from >= 0 && a.to >= 0 && a.from < n && a.to < n);
  const reach = Math.max(0, ...arcs.map((a) => Math.abs(a.to - a.from)));
  const lift = arcs.length ? Math.min(b.h * 0.42, 70 + reach * 44) : 0;
  const top = lift + (arcs.some((a) => a.label) ? 34 : 0);
  const X = (i: number) => left + w * (i + 0.5);
  f.cells.forEach((c, i) => {
    b.next(i ? 0.4 : 1);
    const t = c.tone;
    b.rect({ x: left + w * i, y: top, w, h }, { stroke: "var(--s-rule)", fill: t && t !== "ink" ? wash(t) : "var(--s-paper)", width: 2, part: plain(c.label, b.values) });
    b.label(c.label, X(i), top + h / 2, { size: 30, weight: 600, tone: t && t !== "grey" ? t : "ink", h: "middle", max: w - 8 });
    if (c.sub) b.label(c.sub, X(i), top + h + 10, { size: 23, tone: "muted", h: "middle", v: "top", max: w - 4 });
  });
  arcs.forEach((a) => {
    const x1 = X(a.from), x2 = X(a.to), t = a.tone ?? "blue", up = lift * (0.4 + 0.6 * (Math.abs(a.to - a.from) / reach));
    const weight = a.weight !== undefined ? Math.max(1.5, Math.min(14, b.num(a.weight) * 14)) : 3.5;
    b.next();
    b.path(`M${r(x1)} ${top - 4}C${r(x1)} ${r(top - up * 1.3)} ${r(x2)} ${r(top - up * 1.3)} ${r(x2)} ${top - 7}`, { stroke: tone(t), width: weight, draw: true, opacity: a.weight !== undefined ? 0.8 : 1 });
    if (a.weight === undefined) b.head(x2, top - 5, Math.PI / 2, tone(t));
    b.avoid(Array.from({ length: 13 }, (_, i) => arc(x1, x2, top, up, i / 12)), 8);
  });
  arcs.forEach((a) => {
    if (!a.label) return;
    const x1 = X(a.from), x2 = X(a.to), up = lift * (0.4 + 0.6 * (Math.abs(a.to - a.from) / reach));
    b.near(a.label, [0.5, 0.35, 0.65, 0.25].map((k) => arc(x1, x2, top, up, k)), { size: 24, weight: 600, tone: a.tone ?? "blue", h: "middle", halo: true, gap: 9, prefer: ["s", "n", "e", "w"], bounds: { x: 0, y: 0, w: b.w, h: top }, max: 260 });
  });
  let y = top + h + (f.cells.some((c) => c.sub) ? 48 : 18);
  for (const s of f.spans ?? []) {
    const x1 = left + w * Math.min(s.from, s.to) + 6, x2 = left + w * (Math.max(s.from, s.to) + 1) - 6, t = s.tone ?? "blue";
    b.next();
    b.path(`M${x1} ${y}v12H${x2}v-12`, { stroke: tone(t), width: 3, draw: true });
    const box = b.label(s.label, (x1 + x2) / 2, y + 20, { size: 25, weight: 600, tone: t, h: "middle", v: "top", max: Math.max(220, x2 - x1), part: plain(s.label, b.values) });
    const clash = (f.spans ?? []).some((o) => o !== s && Math.max(o.from, s.from) <= Math.min(o.to, s.to));
    if (clash) y += box.h + 36; // overlapping spans go on lines of their own
  }
  b.used = Math.max(...b.taken.map((t) => t.y + t.h), top + h + (f.cells.some((c) => c.sub) ? 44 : 0));
}
