// Where everything on the knowledge map goes. Topics are islands that drift towards the ones they share ideas with; a
// concept taught in two topics ends up where they overlap. No randomness: the same knowledge gives the same map.

import type { KnowledgeMapData } from "../api";

export interface Point { x: number; y: number }
export interface Spot extends Point {
  id: string;
  /** The label, broken into lines. */
  lines: string[];
  w: number;
  h: number;
}
export interface Island { id: string; title: string; path: string; label: Point; color: number }
export interface Arrangement { spots: Map<string, Spot>; islands: Island[]; box: { x: number; y: number; w: number; h: number } }

export const DOT = 12; // radius of a concept
export const LINE = 20; // of its label
const LABEL_CHARS = 16;
const STEPS = 420;

/** Two or three short lines rather than one long one. */
export function wrap(text: string, max = LABEL_CHARS): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length < max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.slice(0, 3);
}

export function arrange(map: KnowledgeMapData, measure: (text: string) => number): Arrangement {
  const homes = new Map(map.concepts.map((c) => [c.id, map.topics.map((t, i) => (t.concepts.includes(c.id) ? i : -1)).filter((i) => i >= 0)]));
  const spots = new Map<string, Spot>(map.concepts.map((c) => {
    const lines = wrap(c.name);
    return [c.id, { id: c.id, lines, w: Math.max(DOT * 2, ...lines.map(measure)) + 14, h: DOT * 2 + 5 + lines.length * LINE + 8, x: 0, y: 0 }];
  }));

  // Topics first, as discs big enough for their concepts.
  const discs = map.topics.map((t, i) => {
    const area = t.concepts.reduce((s, id) => s + spots.get(id)!.w * spots.get(id)!.h, 0);
    const turn = i * 2.39996, far = 260 * Math.sqrt(i);
    return { x: Math.cos(turn) * far, y: Math.sin(turn) * far * 0.7, r: Math.sqrt((area * 1.45) / Math.PI) + 26 };
  });
  // How close two topics want to be, as a share of their sizes: overlapping only when they really share an idea.
  const near = discs.map(() => discs.map(() => 1.22));
  const tie = (a: string, b: string, to: number) => {
    for (const i of homes.get(a) ?? []) for (const j of homes.get(b) ?? []) if (i !== j) near[i][j] = near[j][i] = Math.min(near[i][j], to);
  };
  for (const l of map.links) tie(l.a, l.b, 1.1);
  for (const c of map.concepts) if ((homes.get(c.id)?.length ?? 0) > 1) tie(c.id, c.id, 0.94);
  for (let step = 0; step < 300; step++) {
    discs.forEach((a, i) => {
      a.x *= 0.999;
      a.y *= 0.965; // a wide map fits a screen better than a tall one
      discs.forEach((b, j) => {
        if (j <= i) return;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const rest = (a.r + b.r) * near[i][j];
        const pull = d < rest ? (d - rest) * 0.5 : near[i][j] < 1.2 ? (d - rest) * 0.03 : 0;
        a.x += (dx / d) * pull;
        a.y += (dy / d) * pull;
        b.x -= (dx / d) * pull;
        b.y -= (dy / d) * pull;
      });
    });
  }

  // Then the concepts along a spiral in the order they are taught, so the thread through them doesn't cross itself.
  const seat = new Map<string, Point>();
  map.topics.forEach((t, i) => t.concepts.forEach((id, k) => {
    // Equal steps along the spiral: the turn grows with the square root of the distance travelled.
    const turns = 0.55 + t.concepts.length / 9, u = Math.sqrt((k + 0.25) / t.concepts.length);
    const turn = u * turns * 2 * Math.PI + i * 1.7, far = discs[i].r * 0.84 * u;
    const at = { x: discs[i].x + Math.cos(turn) * far, y: discs[i].y + Math.sin(turn) * far };
    const other = seat.get(id);
    seat.set(id, other ? { x: (other.x + at.x) / 2, y: (other.y + at.y) / 2 } : at);
  }));
  for (const [id, at] of seat) Object.assign(spots.get(id)!, at);
  const all = [...spots.values()];
  const chains = map.topics.flatMap((t) => t.concepts.slice(1).map((id, k) => [spots.get(t.concepts[k])!, spots.get(id)!] as const));
  const links = map.links.flatMap((l) => (spots.has(l.a) && spots.has(l.b) ? [[spots.get(l.a)!, spots.get(l.b)!] as const] : []));
  const spring = (a: Spot, b: Spot, rest: number, k: number) => {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = ((d - rest) / d) * k;
    a.x += dx * f;
    a.y += dy * f;
    b.x -= dx * f;
    b.y -= dy * f;
  };
  for (let step = 0; step < STEPS; step++) {
    const cool = 1 - step / STEPS;
    for (const [a, b] of chains) spring(a, b, 104, 0.09 * cool);
    for (const [a, b] of links) spring(a, b, 300, 0.004 * cool);
    for (const s of all) {
      const mine = homes.get(s.id)!;
      for (const i of mine) {
        s.x += ((discs[i].x - s.x) * 0.012 * cool) / mine.length;
        s.y += ((discs[i].y - s.y) * 0.012 * cool) / mine.length;
      }
      discs.forEach((d, i) => {
        if (mine.includes(i)) return;
        const dx = s.x - d.x, dy = s.y - d.y, far = Math.hypot(dx, dy) || 1;
        const out = d.r * 1.04;
        if (far < out) {
          s.x += (dx / far) * (out - far) * 0.3;
          s.y += (dy / far) * (out - far) * 0.3;
        }
      });
    }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) apart(all[i], all[j]);
  }

  const islands = map.topics.map((t, i): Island => {
    const points = t.concepts.flatMap((id) => {
      const s = spots.get(id)!, pad = 20;
      const x0 = s.x - s.w / 2 - pad, x1 = s.x + s.w / 2 + pad, y0 = s.y - DOT - pad, y1 = s.y - DOT + s.h + pad;
      return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }];
    });
    const edge = hull(points);
    return { id: t.project_id, title: t.title, path: closed(edge), color: i % 5, label: { x: 0, y: 0 } };
  });
  // Each title goes above or below its island, wherever it covers the least.
  const placed: Box[] = [];
  const grounds = map.topics.map((t): Box => {
    const mine = t.concepts.map((id) => spots.get(id)!), x = Math.min(...mine.map((s) => s.x - s.w / 2)), y = Math.min(...mine.map((s) => s.y)) - DOT;
    return { x, y, w: Math.max(...mine.map((s) => s.x + s.w / 2)) - x, h: Math.max(...mine.map((s) => s.y - DOT + s.h)) - y };
  });
  map.topics.forEach((t, i) => {
    const mine = t.concepts.map((id) => spots.get(id)!), w = measure(t.title) * 1.62 + 20;
    const left = Math.min(...mine.map((s) => s.x - s.w / 2)), right = Math.max(...mine.map((s) => s.x + s.w / 2));
    const top = Math.min(...mine.map((s) => s.y)) - DOT - 48, bottom = Math.max(...mine.map((s) => s.y - DOT + s.h)) + 48;
    let best: Point = { x: (left + right) / 2, y: top }, least = Infinity;
    for (const y of [top, bottom]) for (const u of [0.5, 0.3, 0.7, 0.1, 0.9]) {
      const x = left + (right - left) * u, box = { x: x - w / 2, y: y - 26, w, h: 34 };
      const cost = [...all.map((s) => ({ x: s.x - s.w / 2, y: s.y - DOT, w: s.w, h: s.h })), ...placed].reduce((s, o) => s + covered(box, o), 0) + (y === bottom ? 250 : 0) + Math.abs(u - 0.5) * 700
        + grounds.reduce((s, g, j) => s + (j === i ? 0 : covered(box, g) * 0.3), 0);
      if (cost < least) [least, best] = [cost, { x, y }];
    }
    islands[i].label = best;
    placed.push({ x: best.x - w / 2, y: best.y - 26, w, h: 34 });
  });
  const xs = [...all.flatMap((s) => [s.x - s.w / 2, s.x + s.w / 2]), ...placed.flatMap((p) => [p.x, p.x + p.w])], ys = [...all.flatMap((s) => [s.y - DOT, s.y + s.h]), ...placed.flatMap((p) => [p.y, p.y + p.h])];
  const pad = 46, x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { spots, islands, box: { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y } };
}

interface Box { x: number; y: number; w: number; h: number }
const covered = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Push two labelled dots apart along the direction that takes the least moving. */
function apart(a: Spot, b: Spot): void {
  const ox = (a.w + b.w) / 2 - Math.abs(b.x - a.x), oy = (a.h + b.h) / 2 - Math.abs(b.y - a.y + (b.h - a.h) / 2);
  if (ox <= 0 || oy <= 0) return;
  if (ox < oy) {
    const by = (ox / 2) * (b.x >= a.x ? 1 : -1);
    a.x -= by;
    b.x += by;
  } else {
    const by = (oy / 2) * (b.y >= a.y ? 1 : -1);
    a.y -= by;
    b.y += by;
  }
}

/** Andrew's monotone chain. */
export function hull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

/** A soft closed outline through points. */
function closed(p: Point[]): string {
  const n = p.length, mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(p[n - 1], p[0]);
  return `M${start.x.toFixed(1)} ${start.y.toFixed(1)}` + p.map((q, i) => {
    const to = mid(q, p[(i + 1) % n]);
    return `Q${q.x.toFixed(1)} ${q.y.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
  }).join("") + "Z";
}
