// Curves, data and marks on axes. Everything is labelled where it is (no legend), labels look for free space,
// and the axes stay put while the student moves a value.

import { show, usual } from "../formula";
import { type Board, type Box, type Point, SERIES, smooth, spread, tone, wash } from "../board";
import { plain } from "../rich";
import type { PlotFigure, Tone, Value } from "../types";

const SAMPLES = 160;
const TICK = 23;

export interface PlotHandle {
  box: Box;
  /** The curve a guess is about, in data units. */
  curve: Point[];
  toScreen: (x: number, y: number) => Point;
  toData: (x: number, y: number) => Point;
  /** Points the student can drag along the curve: which value they move. */
  drags: { at: Point; id: string }[];
  yRange: [number, number];
}
/** Kept between redraws, so the axes hold still. */
export interface PlotMemo { x?: [number, number]; y?: [number, number]; gutter?: number }

export function niceTicks(from: number, to: number, count: number): number[] {
  const span = to - from;
  if (!(span > 0)) return [from];
  const raw = span / count, base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * base).find((s) => span / s <= count + 0.01) ?? 10 * base;
  const out: number[] = [];
  for (let v = Math.ceil(from / step - 1e-9) * step; v <= to + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
function logTicks(from: number, to: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(from)); e <= Math.ceil(Math.log10(to)); e++) out.push(10 ** e);
  const skip = Math.ceil(out.length / 7);
  return out.filter((v, i) => i % skip === 0 && v >= from * 0.999 && v <= to * 1.001);
}
const decimalsFor = (ticks: number[], given = "") => {
  let format = usual(given);
  if (/\d/.test(format)) format = format.replace(/\d+/, "");
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1;
  const d = Math.max(0, Math.min(6, ...[Math.ceil(-Math.log10(step) - 1e-9)]));
  const places = ticks.some((t) => Math.abs(t * 10 ** d - Math.round(t * 10 ** d)) > 1e-6) ? d + 1 : d;
  if (ticks.some((t) => Math.abs(t) >= 1e6)) return format;
  const m = /^([$€£¥]?)(.*)$/.exec(format)!;
  return `${m[1]}${places}${m[2]}`;
};

export function plot(b: Board, given: PlotFigure, knobs: Value[], memo: PlotMemo): PlotHandle {
  const f = { ...given, x: { ...given.x }, y: { ...given.y } };
  const { formulas, scope } = b.values;
  const at = (expr: string, x: number, s = scope) => formulas.value(expr, { ...s, x });
  const curves = f.curves ?? [], data = f.data ?? [], points = f.points ?? [];
  const seriesTone = (i: number, own?: Tone): Tone => own ?? SERIES[i % SERIES.length];

  // The span of x, from the axis or the data.
  const dataX = data.flatMap((d) => d.points.map((p) => b.num(p[0])));
  const pointX = points.map((p) => b.num(p.x));
  if (memo.x) [f.x.min, f.x.max] = memo.x;
  const x0 = f.x.min !== undefined ? b.num(f.x.min) : Math.min(...dataX, ...pointX, ...(dataX.length || pointX.length ? [] : [0]));
  const x1 = f.x.max !== undefined ? b.num(f.x.max) : Math.max(...dataX, ...pointX, ...(dataX.length || pointX.length ? [] : [10]));
  memo.x = [x0, x1];
  const lx = f.x.log && x0 > 0, ly = f.y.log;
  const xs = Array.from({ length: SAMPLES + 1 }, (_, i) => (lx ? x0 * (x1 / x0) ** (i / SAMPLES) : x0 + ((x1 - x0) * i) / SAMPLES));
  const within = (c: { from?: string | number; to?: string | number }) => {
    const lo = c.from !== undefined ? b.num(c.from) : x0, hi = c.to !== undefined ? b.num(c.to) : x1;
    return [lo, ...xs.filter((x) => x > lo && x < hi), hi];
  };

  if (!memo.y) {
    /** The range of all curves, without letting a pole flatten the rest. */
    const range = (s: typeof scope): [number, number] | null => {
      const ys = curves.flatMap((c) => xs.map((x) => at(c.f, x, s))).filter(Number.isFinite).sort((p, q) => p - q);
      if (!ys.length) return null;
      const last = ys.length - 1, lo = ys[Math.floor(last * 0.01)], hi = ys[Math.ceil(last * 0.99)], reach = hi - lo;
      return [ys[0] < lo - reach ? lo : ys[0], ys[last] > hi + reach ? hi : ys[last]];
    };
    const seen: number[] = range(scope) ?? [];
    for (const d of data) for (const p of d.points) seen.push(b.num(p[1]));
    for (const p of points) if (p.y !== undefined) seen.push(b.num(p.y));
    for (const rule of f.rules ?? []) if (rule.y !== undefined) seen.push(b.num(rule.y));
    if (!seen.length) seen.push(0, 1);
    // Leave some room for where the curves go when a value is moved, but not so much that they look flat now.
    const bottom = Math.min(...seen), ceiling = Math.max(...seen), room = (ceiling - bottom || 1) * 0.3;
    for (const k of knobs) for (const v of [k.min!, k.max!]) {
      const there = range({ ...scope, [k.id]: v });
      if (there) seen.push(Math.max(there[0], bottom - room), Math.min(there[1], ceiling + room));
    }
    let lo = Math.min(...seen), hi = Math.max(...seen);
    if (!ly) {
      if (lo > 0 && lo < (hi - lo) * 0.6) lo = 0; // close to zero already: start there
      const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
      hi += pad;
      if (lo !== 0) lo -= pad;
    }
    if (Math.min(...seen) >= -1e-9 * Math.abs(hi)) lo = Math.max(lo, 0); // nothing below zero, so no room is made for it
    if (f.y.min !== undefined) lo = b.num(f.y.min);
    if (f.y.max !== undefined) hi = b.num(f.y.max);
    if (ly) lo = Math.max(lo, hi / 1e9);
    if (!ly) {
      const t = niceTicks(lo, hi, 5), step = t.length > 1 ? t[1] - t[0] : 0;
      if (step && f.y.min === undefined) lo = Math.floor(lo / step + 1e-9) * step;
      if (step && f.y.max === undefined && hi - t[t.length - 1] > step * 0.45) hi = Math.ceil(hi / step - 1e-9) * step;
    }
    memo.y = hi > lo ? [lo, hi] : [lo - 1, lo + 1];
  }
  const [y0, y1] = memo.y;

  const xt = lx ? logTicks(x0, x1) : niceTicks(x0, x1, 7), yt = ly ? logTicks(y0, y1) : niceTicks(y0, y1, b.h > 420 ? 6 : 4);
  const xf = decimalsFor(xt, f.x.format), yf = decimalsFor(yt, f.y.format);

  // Room for what stands around the plot.
  const tickW = b.bare ? 0 : Math.max(...yt.map((t) => b.measure(show(t, yf), { size: TICK }).w));
  const named = [...curves.map((c, i) => ({ name: c.name, tone: seriesTone(i, c.tone) })), ...data.filter((d) => d.line).map((d, i) => ({ name: d.name, tone: seriesTone(curves.length + i, d.tone) }))];
  const endSize = { size: 25, weight: 600, max: 210, line: 1.15 };
  const gutter = memo.gutter ??= Math.max(16, ...named.filter((n) => n.name).map((n) => b.measure(n.name!, endSize).w + 24));
  const top = f.y.label ? 46 : 14;
  const box: Box = { x: tickW + 18, y: top, w: b.w - tickW - 18 - gutter, h: b.h - top - (f.x.label ? 78 : 42) };
  const X = (x: number) => box.x + (lx ? Math.log(x / x0) / Math.log(x1 / x0) : (x - x0) / (x1 - x0)) * box.w;
  const Y = (y: number) => box.y + box.h - (ly ? Math.log(Math.max(y, y0) / y0) / Math.log(y1 / y0) : (y - y0) / (y1 - y0)) * box.h;
  const clip = b.clip({ x: box.x - 4, y: box.y - 6, w: box.w + 8, h: box.h + 12 });

  // Axes.
  if (b.bare) b.line(box.x, box.y, box.x, box.y + box.h, { stroke: "var(--s-rule)", width: 2, still: true });
  else for (const t of yt) {
    b.line(box.x, Y(t), box.x + box.w, Y(t), { stroke: "var(--s-line)", width: t === 0 && y0 < 0 ? 2.5 : 1.25, still: true });
    b.label(show(t, yf), box.x - 14, Y(t), { size: TICK, tone: "muted", h: "right", still: true });
  }
  b.line(box.x, box.y + box.h, box.x + box.w, box.y + box.h, { stroke: "var(--s-rule)", width: 2, still: true });
  if (!b.bare) for (const t of xt) {
    b.line(X(t), box.y + box.h, X(t), box.y + box.h + 8, { stroke: "var(--s-rule)", width: 2, still: true });
    b.label(show(t, xf), X(t), box.y + box.h + 12, { size: TICK, tone: "muted", h: "middle", v: "top", still: true });
  }
  if (f.y.label) b.label(f.y.label, 0, 0, { size: 24, weight: 600, v: "top", max: b.w * 0.7, still: true, part: `${plain(f.y.label, b.values)} axis` });
  if (f.x.label) b.label(f.x.label, box.x + box.w, b.h, { size: 24, weight: 600, h: "right", v: "bottom", max: box.w, still: true, part: `${plain(f.x.label, b.values)} axis` });
  b.next();

  // Regions first: they lie under everything.
  for (const band of f.bands ?? []) {
    const side = band.axis === "y";
    const lo = Math.max(b.num(band.from), side ? y0 : x0), hi = Math.min(b.num(band.to), side ? y1 : x1);
    if (!(hi > lo)) continue;
    const area = side ? { x: box.x, y: Y(hi), w: box.w, h: Y(lo) - Y(hi) } : { x: X(lo), y: box.y, w: X(hi) - X(lo), h: box.h };
    b.rect(area, { fill: wash(band.tone, "amber"), part: band.label ? plain(band.label, b.values) : undefined });
    if (band.label) b.label(band.label, side ? area.x + 14 : area.x + area.w / 2, area.y + 10, { size: 23, weight: 600, tone: band.tone ?? "amber", v: "top", h: side ? "left" : "middle", max: side ? 360 : Math.max(120, area.w - 12) });
  }

  const sampled = curves.map((c) => within(c).map((x) => ({ x, y: at(c.f, x) })).filter((p) => Number.isFinite(p.y)));
  const find = (name: string) => {
    const i = curves.findIndex((c, k) => c.name === name || c.f === name || String(k) === name);
    return i >= 0 ? sampled[i] : sampled[0];
  };
  if (f.area && sampled.length) {
    const lo = f.area.from !== undefined ? b.num(f.area.from) : x0, hi = f.area.to !== undefined ? b.num(f.area.to) : x1;
    const upperExpr = curves[Math.max(0, sampled.indexOf(find(f.area.under)))].f, lowerExpr = f.area.over !== undefined ? curves[Math.max(0, sampled.indexOf(find(f.area.over)))].f : null;
    const inside = [lo, ...xs.filter((x) => x > lo && x < hi), hi];
    const floor = ly ? y0 : Math.max(y0, Math.min(0, y1));
    const up = inside.map((x) => ({ x: X(x), y: Y(at(upperExpr, x)) })), down = inside.map((x) => ({ x: X(x), y: Y(lowerExpr ? at(lowerExpr, x) : floor) })).reverse();
    b.next();
    b.path(`M${[...up, ...down].map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}Z`, { fill: wash(f.area.tone, "blue"), clip, part: f.area.label ? plain(f.area.label, b.values) : undefined });
    if (f.area.label) {
      const mid = up[Math.floor(up.length / 2)], under = down[Math.floor(down.length / 2)];
      b.label(f.area.label, mid.x, (mid.y + under.y) / 2, { size: 24, weight: 600, tone: f.area.tone ?? "blue", h: "middle", max: Math.max(140, X(hi) - X(lo) - 20) });
    }
  }

  // Lines.
  const ends: { at: Point; name: string; tone: Tone }[] = [];
  const drawLine = (pts: Point[], t: Tone, name: string | undefined, dashed?: boolean, curved = false) => {
    const screen = pts.map((p) => ({ x: X(p.x), y: Y(p.y) }));
    b.next(2);
    b.path(curved ? smooth(screen) : `M${screen.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}`, {
      stroke: tone(t), width: 4.5, dash: dashed ? "10 11" : undefined, draw: true, clip, part: name ? plain(name, b.values) : "curve",
    });
    b.avoid(screen.filter((p) => p.y >= box.y - 4 && p.y <= box.y + box.h + 4));
    const inside = screen.filter((p) => p.y >= box.y - 2 && p.y <= box.y + box.h + 2);
    if (name && inside.length) ends.push({ at: inside[inside.length - 1], name, tone: t });
  };
  curves.forEach((c, i) => sampled[i].length && drawLine(sampled[i], seriesTone(i, c.tone), c.name, c.dashed));
  data.forEach((d, i) => {
    const t = seriesTone(curves.length + i, d.tone);
    const pts = d.points.map((p) => ({ x: b.num(p[0]), y: b.num(p[1]) }));
    if (d.line) drawLine([...pts].sort((p, q) => p.x - q.x), t, d.name, false, true);
    else b.next();
    if (!d.line || pts.length <= 12) for (const p of pts) {
      b.circle(X(p.x), Y(p.y), d.line ? 6 : 7.5, { fill: tone(t), opacity: d.line ? 1 : 0.75 });
      b.taken.push({ x: X(p.x) - 8, y: Y(p.y) - 8, w: 16, h: 16 });
    }
    if (!d.line && d.name) b.near(d.name, { x: X(pts[pts.length - 1].x), y: Y(pts[pts.length - 1].y) }, { size: 25, weight: 600, tone: t, bounds: box });
  });
  const heights = ends.map((e) => b.measure(e.name, endSize).h);
  spread(ends.map((e, i) => ({ at: e.at.y, size: heights[i] })), 0, box.y + box.h, 4).forEach((y, i) => {
    const e = ends[i];
    const x = Math.max(box.x + box.w, e.at.x) + 12;
    if (e.at.x < box.x + box.w - 30) b.near(e.name, e.at, { ...endSize, tone: e.tone, prefer: ["n", "ne", "e", "se", "nw", "sw", "s"] });
    else b.label(e.name, x, y, { ...endSize, tone: e.tone });
  });

  for (const rule of f.rules ?? []) {
    const t = rule.tone ?? "grey";
    b.next();
    if (rule.x !== undefined) {
      const x = X(b.num(rule.x));
      if (x < box.x - 1 || x > box.x + box.w + 1) continue;
      b.line(x, box.y, x, box.y + box.h, { stroke: tone(t), width: 2.5, dash: "3 9" });
      if (rule.label) b.near(rule.label, { x, y: box.y + 22 }, { size: 23, weight: 600, tone: t, bounds: { ...box, w: box.w + gutter }, prefer: ["e", "w"], max: 260 });
      b.avoid([{ x, y: box.y }, { x, y: box.y + box.h }], 4);
    }
    if (rule.y !== undefined) {
      const y = Y(b.num(rule.y));
      if (y < box.y - 1 || y > box.y + box.h + 1) continue;
      b.line(box.x, y, box.x + box.w, y, { stroke: tone(t), width: 2.5, dash: "3 9" });
      if (rule.label) b.near(rule.label, { x: box.x + 90, y }, { size: 23, weight: 600, tone: t, bounds: box, prefer: ["n", "s"], gap: 8, max: 340 });
      b.avoid([{ x: box.x, y }, { x: box.x + box.w, y }], 4);
    }
  }

  const line = data.find((d) => d.line)?.points.map((p) => ({ x: b.num(p[0]), y: b.num(p[1]) }));

  // Points last, on top. A point that sits at a value the student can move can itself be dragged.
  const drags: PlotHandle["drags"] = [];
  const spots = points.map((p) => {
    const x = b.num(p.x), y = p.y !== undefined ? b.num(p.y) : curves.length ? at(curves[0].f, x) : NaN;
    return { ...p, sx: X(x), sy: Y(y), ok: Number.isFinite(y) && x >= x0 - 1e-9 && x <= x1 + 1e-9 };
  }).filter((p) => p.ok);
  for (const p of spots) b.taken.push({ x: p.sx - 13, y: p.sy - 13, w: 26, h: 26 });
  for (const p of spots) {
    const t = p.tone ?? "ink";
    b.next();
    if (p.drop) b.path(`M${p.sx} ${box.y + box.h}V${p.sy}H${box.x}`, { stroke: tone(t), width: 2, dash: "2 8" });
    const dot = b.circle(p.sx, p.sy, 10, { fill: tone(t), stroke: "var(--s-paper)", width: 4 });
    if (typeof p.x === "string" && knobs.some((k) => k.id === p.x)) {
      dot.classList.add("s-drag");
      dot.dataset.knob = p.x;
      drags.push({ at: { x: p.sx, y: p.sy }, id: p.x });
    }
    if (p.label) b.near(p.label, { x: p.sx, y: p.sy }, { size: 26, weight: 600, tone: t, bounds: { x: box.x, y: 0, w: b.w - box.x, h: box.y + box.h }, max: 300, gap: 20, part: plain(p.label, b.values) });
  }

  return {
    box, drags, curve: sampled[0] ?? line ?? [], yRange: [y0, y1],
    toScreen: (x, y) => ({ x: X(x), y: Y(y) }),
    toData: (sx, sy) => {
      const u = Math.max(0, Math.min(1, (sx - box.x) / box.w)), w = Math.max(0, Math.min(1, (box.y + box.h - sy) / box.h));
      return { x: lx ? x0 * (x1 / x0) ** u : x0 + u * (x1 - x0), y: ly ? y0 * (y1 / y0) ** w : y0 + w * (y1 - y0) };
    },
  };
}
