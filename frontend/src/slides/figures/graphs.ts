// Boxes and arrows: flows, message sequences, trees. The model names nodes and links; layers, order and routes are
// worked out here so arrows don't cross boxes and labels sit in the clear.

import { type Board, type Box, type Point, r, tone, wash } from "../board";
import { plain } from "../rich";
import type { FlowFigure, SequenceFigure, Tone, TreeFigure } from "../types";

const TEXT = 27, SUB = 23;

interface Node { id: string; w: number; h: number; layer: number; order: number; x: number; y: number; ghost?: boolean }

/** Which links have to point backwards for the rest to be a proper order. */
export function backEdges(ids: string[], edges: { from: string; to: string }[]): Set<number> {
  const state = new Map<string, 1 | 2>(), back = new Set<number>();
  const visit = (id: string) => {
    state.set(id, 1);
    edges.forEach((e, i) => {
      if (e.from !== id) return;
      if (state.get(e.to) === 1) back.add(i);
      else if (!state.has(e.to)) visit(e.to);
    });
    state.set(id, 2);
  };
  const entered = new Set(edges.map((e) => e.to));
  for (const id of [...ids.filter((x) => !entered.has(x)), ...ids]) if (!state.has(id)) visit(id);
  return back;
}

/** How far along each node is: one more than the furthest node that leads to it. */
export function layers(ids: string[], edges: { from: string; to: string }[], back: Set<number>): Map<string, number> {
  const layer = new Map(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    edges.forEach((e, i) => {
      if (back.has(i) || e.from === e.to) return;
      const at = layer.get(e.from)! + 1;
      if (at > layer.get(e.to)!) {
        layer.set(e.to, at);
        moved = true;
      }
    });
    if (!moved) break;
  }
  return layer;
}

export function flow(b: Board, f: FlowFigure): void {
  const ids = f.nodes.map((n) => n.id);
  const edges = f.edges.filter((e) => ids.includes(e.from) && ids.includes(e.to) && e.from !== e.to);
  const back = backEdges(ids, edges), layer = layers(ids, edges, back);
  const depth = Math.max(...layer.values()) + 1;
  const widest = Math.max(...Array.from({ length: depth }, (_, l) => ids.filter((id) => layer.get(id) === l).length));
  const across = f.direction ? f.direction === "across" : depth <= 6 && depth >= widest * 0.6;

  const room = across ? b.w / depth : b.w / widest;
  const boxMax = Math.min(across ? Math.max(room * 0.72, room - 110) : room - 46, 330);
  const nodes = new Map<string, Node>();
  for (const n of f.nodes) {
    const head = b.measure(n.label, { size: TEXT, weight: 650, max: boxMax - 44, line: 1.2, h: "middle" });
    const sub = n.sub ? b.measure(n.sub, { size: SUB, max: boxMax - 44, line: 1.25, h: "middle" }) : { w: 0, h: -6 };
    if (sub.h > 40 && (n.sub?.length ?? 0) < 18) b.cramped = true;
    const choice = n.shape === "choice";
    nodes.set(n.id, { id: n.id, w: Math.max(130, head.w + 48, sub.w + 44) + (choice ? 44 : 0), h: Math.max(74, head.h + sub.h + 42) + (choice ? 16 : 0), layer: layer.get(n.id)!, order: 0, x: 0, y: 0 });
  }
  // Links that skip layers pass through ghosts, which take part in the ordering so the line has its own lane.
  const routes = edges.map((e, i) => {
    if (back.has(i)) return [e.from, e.to];
    const from = nodes.get(e.from)!, to = nodes.get(e.to)!, via: string[] = [];
    for (let l = from.layer + 1; l < to.layer; l++) {
      const id = `~${i}:${l}`;
      nodes.set(id, { id, w: 24, h: 24, layer: l, order: 0, x: 0, y: 0, ghost: true });
      via.push(id);
    }
    return [e.from, ...via, e.to];
  });
  const ranks = Array.from({ length: depth }, (_, l) => [...nodes.values()].filter((n) => n.layer === l));
  ranks.forEach((rank) => rank.forEach((n, i) => (n.order = i)));
  const links = routes.flatMap((path, i) => (back.has(i) ? [] : path.slice(1).map((to, k) => [path[k], to] as const)));
  for (let sweep = 0; sweep < 8; sweep++) {
    const down = sweep % 2 === 0;
    for (const rank of down ? ranks : [...ranks].reverse()) {
      const pull = new Map(rank.map((n) => {
        const near = links.filter(([x, y]) => (down ? y : x) === n.id).map(([x, y]) => nodes.get(down ? x : y)!.order);
        return [n.id, near.length ? near.reduce((s, v) => s + v, 0) / near.length : n.order];
      }));
      rank.sort((p, q) => pull.get(p.id)! - pull.get(q.id)! || p.order - q.order);
      rank.forEach((n, i) => (n.order = i));
    }
  }

  // An arrow that goes back leaves and arrives underneath, so nothing may stand below the boxes at its ends.
  if (across && back.size) {
    const ends = new Set(edges.flatMap((e, i) => (back.has(i) ? [e.from, e.to] : [])));
    for (const rank of ranks) rank.sort((p, q) => Number(ends.has(p.id)) - Number(ends.has(q.id)) || p.order - q.order);
  }

  // Coordinates: `main` runs along the arrows, `side` across them.
  const size = (n: Node) => (across ? { main: n.w, side: n.h } : { main: n.h, side: n.w });
  const total = across ? { main: b.w, side: b.h } : { main: b.h, side: b.w };
  const loops = back.size ? 74 : 0;
  const thick = ranks.map((rank) => Math.max(...rank.map((n) => (n.ghost ? 0 : size(n).main)), 30));
  const labelled = edges.some((e) => e.label);
  const free = total.main - thick.reduce((s, t) => s + t, 0) - (across ? 0 : loops);
  const step = depth > 1 ? Math.max(38, Math.min(labelled ? 210 : 150, free / (depth - 1))) : 0;
  const said = edges.filter((e, i) => e.label && !back.has(i)).map((e) => b.measure(e.label!, { size: 23, weight: 550, max: 220 }).w);
  if (across && said.length && step < Math.min(150, Math.max(...said)) + 26) b.cramped = true;
  if (across && free < step * (depth - 1)) b.cramped = true; // the boxes alone are too wide for the room
  let main = Math.max(0, (total.main - (across ? 0 : loops) - thick.reduce((s, t) => s + t, 0) - step * (depth - 1)) / 2);
  const gap = across ? 34 : 40;
  const mains = ranks.map((_, l) => {
    const at = main + thick[l] / 2;
    main += thick[l] + step;
    return at;
  });
  const sideRoom = total.side - (across ? loops : 0);
  const place = new Map<string, number>();
  ranks.forEach((rank) => {
    const need = rank.reduce((s, n) => s + size(n).side, 0) + gap * (rank.length - 1);
    const slack = Math.min(across ? 46 : 60, Math.max(0, (sideRoom - need) / Math.max(1, rank.length)));
    let at = (sideRoom - need - slack * (rank.length - 1)) / 2;
    for (const n of rank) {
      place.set(n.id, at + size(n).side / 2);
      at += size(n).side + gap + slack;
    }
  });
  // Ease every node towards its neighbours without letting a rank collide with itself.
  for (let pass = 0; pass < 12; pass++) {
    for (const rank of pass % 2 ? ranks : [...ranks].reverse()) {
      const want = rank.map((n) => {
        const near = links.filter((l) => l.includes(n.id)).map(([x, y]) => place.get(x === n.id ? y : x)!);
        return near.length ? near.reduce((s, v) => s + v, 0) / near.length : place.get(n.id)!;
      });
      const half = rank.map((n) => size(n).side / 2);
      const at = want.slice();
      for (let k = 0; k < 30; k++) {
        for (let i = 1; i < at.length; i++) {
          const short = half[i - 1] + half[i] + gap - (at[i] - at[i - 1]);
          if (short > 0) {
            at[i - 1] -= short / 2;
            at[i] += short / 2;
          }
        }
        at.forEach((v, i) => (at[i] = Math.max(half[i], Math.min(sideRoom - half[i], v))));
      }
      rank.forEach((n, i) => place.set(n.id, at[i]));
    }
  }
  let least = Infinity, most = 0;
  for (const n of nodes.values()) {
    const side = place.get(n.id)!;
    n.x = across ? mains[n.layer] : side;
    n.y = across ? side : mains[n.layer];
    if (!n.ghost) {
      least = Math.min(least, n.y - n.h / 2);
      most = Math.max(most, n.y + n.h / 2);
    }
  }
  if (across) for (const n of nodes.values()) n.y -= least; // sit at the top; the slide centres the whole figure
  const bottom = across ? most - least : most;
  b.used = bottom + loops;

  for (const n of f.nodes) {
    const at = nodes.get(n.id)!;
    b.taken.push({ x: at.x - at.w / 2, y: at.y - at.h / 2, w: at.w, h: at.h });
  }
  const drawNode = (n: FlowFigure["nodes"][number]) => {
    const at = nodes.get(n.id)!;
    const x = at.x - at.w / 2, y = at.y - at.h / 2;
    const stroke = n.tone && n.tone !== "ink" ? tone(n.tone) : "var(--s-rule)";
    const fill = n.tone && n.tone !== "ink" ? wash(n.tone) : "var(--s-paper)";
    if (n.shape === "choice") b.path(`M${x + 30} ${y}H${x + at.w - 30}L${x + at.w} ${at.y}L${x + at.w - 30} ${y + at.h}H${x + 30}L${x} ${at.y}Z`, { stroke, fill, width: 2.5, part: plain(n.label, b.values) });
    else if (n.shape === "store") {
      b.path(`M${x} ${y + 11}V${y + at.h - 11}C${x} ${y + at.h + 4} ${x + at.w} ${y + at.h + 4} ${x + at.w} ${y + at.h - 11}V${y + 11}`, { stroke, fill, width: 2.5, part: plain(n.label, b.values) });
      b.path(`M${x} ${y + 11}C${x} ${y - 4} ${x + at.w} ${y - 4} ${x + at.w} ${y + 11}C${x + at.w} ${y + 26} ${x} ${y + 26} ${x} ${y + 11}Z`, { stroke, fill, width: 2.5 });
    } else b.rect({ x, y, w: at.w, h: at.h }, { stroke, fill, width: 2.5, radius: n.shape === "round" ? at.h / 2 : 10, part: plain(n.label, b.values) });
    const max = at.w - (n.shape === "choice" ? 80 : 36);
    const style = { size: TEXT, weight: 650, max, line: 1.2, h: "middle" as const };
    const sub = n.sub ? b.measure(n.sub, { size: SUB, max, line: 1.25, h: "middle" }).h + 5 : 0;
    const drop = n.shape === "store" ? 6 : 0;
    const head = b.label(n.label, at.x, at.y - sub / 2 + drop, { ...style, tone: n.tone && n.tone !== "grey" ? n.tone : "ink", hold: false });
    if (n.sub) b.label(n.sub, at.x, head.y + head.h + 4, { size: SUB, tone: "muted", max, line: 1.25, h: "middle", v: "top", hold: false });
  };

  // Where on a box's edge a line lands, spread out when several share a side.
  const ports = new Map<string, number>();
  const port = (id: string, end: "out" | "in", i: number) => {
    const key = `${id}:${end}`;
    const mine = routes.map((p, k) => ({ k, other: end === "out" ? p[1] : p[p.length - 2], me: end === "out" ? p[0] : p[p.length - 1] })).filter((p) => p.me === id && !back.has(p.k));
    mine.sort((p, q) => place.get(p.other)! - place.get(q.other)!);
    const n = mine.length, at = mine.findIndex((p) => p.k === i);
    ports.set(key, n);
    const s = size(nodes.get(id)!).side;
    return (at - (n - 1) / 2) * Math.min(26, (s * 0.6) / Math.max(1, n - 1 || 1));
  };
  const trails: { points: Point[]; e: FlowFigure["edges"][number]; loop: boolean; tone: Tone }[] = edges.map((e, i) => {
    const t: Tone = e.tone ?? "grey";
    if (back.has(i)) {
      const a = nodes.get(e.from)!, z = nodes.get(e.to)!, y = bottom + 40;
      return across
        ? { e, loop: true, tone: t, points: [{ x: a.x, y: a.y + a.h / 2 }, { x: a.x, y }, { x: z.x, y }, { x: z.x, y: z.y + z.h / 2 }] }
        : { e, loop: true, tone: t, points: [{ x: a.x + a.w / 2, y: a.y }, { x: Math.max(a.x + a.w / 2, z.x + z.w / 2) + 60, y: a.y }, { x: Math.max(a.x + a.w / 2, z.x + z.w / 2) + 60, y: z.y }, { x: z.x + z.w / 2, y: z.y }] };
    }
    const path = routes[i].map((id) => nodes.get(id)!);
    const from = path[0], to = path[path.length - 1], a = port(e.from, "out", i), z = port(e.to, "in", i);
    const start = across ? { x: from.x + from.w / 2, y: from.y + a } : { x: from.x + a, y: from.y + from.h / 2 };
    const stop = across ? { x: to.x - to.w / 2, y: to.y + z } : { x: to.x + z, y: to.y - to.h / 2 };
    return { e, loop: false, tone: t, points: [start, ...path.slice(1, -1).map((n) => ({ x: n.x, y: n.y })), stop] };
  });

  for (let l = 0; l < depth; l++) {
    b.next();
    for (const n of f.nodes) if (layer.get(n.id) === l) drawNode(n);
    b.next();
    trails.forEach((trail, i) => {
      const when = back.has(i) ? l === depth - 1 : layer.get(trail.e.from) === l;
      if (when) wire(b, trail, across);
    });
  }
  trails.forEach((trail) => trail.e.label && b.near(trail.e.label, middle(trail), {
    size: 23, weight: 550, tone: trail.tone === "grey" ? "muted" : trail.tone, h: "middle", halo: true, max: across ? Math.max(120, step + 26) : 260, line: 1.2, gap: 10,
    prefer: across ? ["n", "s", "ne", "se"] : ["e", "w", "ne", "se"],
  }));
}

function wire(b: Board, t: { points: Point[]; e: { dashed?: boolean }; loop: boolean; tone: Tone }, across: boolean): void {
  const stroke = t.tone === "grey" ? "var(--s-wire)" : tone(t.tone);
  const p = t.points, last = p[p.length - 1], before = p[p.length - 2];
  let d = `M${r(p[0].x)} ${r(p[0].y)}`;
  if (t.loop) {
    const c = 22;
    for (let i = 1; i < p.length - 1; i++) {
      const from = towards(p[i], p[i - 1], c), to = towards(p[i], p[i + 1], c);
      d += `L${r(from.x)} ${r(from.y)}Q${r(p[i].x)} ${r(p[i].y)} ${r(to.x)} ${r(to.y)}`;
    }
    d += `L${r(last.x)} ${r(last.y)}`;
  } else {
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], z = p[i], bend = across ? (z.x - a.x) / 2 : (z.y - a.y) / 2;
      d += across ? `C${r(a.x + bend)} ${r(a.y)} ${r(z.x - bend)} ${r(z.y)} ${r(z.x)} ${r(z.y)}` : `C${r(a.x)} ${r(a.y + bend)} ${r(z.x)} ${r(z.y - bend)} ${r(z.x)} ${r(z.y)}`;
    }
  }
  b.path(d, { stroke, width: 3, dash: t.e.dashed ? "8 9" : undefined, draw: true });
  b.head(last.x, last.y, t.loop ? Math.atan2(last.y - before.y, last.x - before.x) : across ? 0 : Math.PI / 2, stroke);
  b.avoid(p, 6);
}
const towards = (from: Point, to: Point, by: number): Point => {
  const d = Math.hypot(to.x - from.x, to.y - from.y) || 1, k = Math.min(by, d / 2) / d;
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
};
/** Where a line's label may sit, best first: near its own start, where it is clear which line it belongs to. */
function middle(t: { points: Point[]; loop: boolean }): Point[] {
  const p = t.points;
  if (t.loop) return [0.5, 0.3, 0.7].map((k) => ({ x: p[1].x + (p[2].x - p[1].x) * k, y: (p[1].y + p[2].y) / 2 }));
  const [a, z] = p, bend = (k: number) => k * k * (3 - 2 * k);
  return (p.length > 2 ? [0.55, 0.75, 0.4] : [0.5, 0.36, 0.64]).map((k) => ({ x: a.x + (z.x - a.x) * k, y: a.y + (z.y - a.y) * bend(k) }));
}

/** Who says what to whom, from top to bottom. */
export function sequence(b: Board, f: SequenceFigure): void {
  const n = f.actors.length, lane = b.w / n;
  const heads = f.actors.map((a) => b.measure(a, { size: 28, weight: 650, max: lane - 40, h: "middle" }));
  const headH = Math.max(...heads.map((h) => h.h)) + 30;
  const X = (i: number) => lane * (Math.max(0, Math.min(n - 1, i)) + 0.5);
  const say = f.messages.map((m) => b.measure(m.label, { size: 25, weight: 550, max: Math.max(lane * Math.max(1, Math.abs(m.to - m.from)) - 40, 200), line: 1.2 }));
  const pitch = Math.min(98, (b.h - headH - 30) / Math.max(1, f.messages.length));
  const bottom = headH + 22 + pitch * f.messages.length;
  f.actors.forEach((a, i) => {
    b.line(X(i), headH, X(i), bottom, { stroke: "var(--s-line)", width: 2.5, still: true });
    b.rect({ x: X(i) - heads[i].w / 2 - 26, y: 0, w: heads[i].w + 52, h: headH }, { stroke: "var(--s-rule)", fill: "var(--s-paper)", radius: 10, part: plain(a, b.values) });
    b.label(a, X(i), headH / 2, { size: 28, weight: 650, max: lane - 40, h: "middle" });
  });
  f.messages.forEach((m, i) => {
    const y = headH + 22 + pitch * (i + 1) - 16, a = X(m.from), z = X(m.to), t = m.tone ?? "blue", back = z < a;
    b.next();
    if (m.from === m.to) {
      b.path(`M${a} ${y - 26}h46v26h-40`, { stroke: tone(t), width: 3, draw: true });
      b.head(a + 5, y, Math.PI, tone(t));
      b.label(m.label, a + 60, y - 13, { size: 25, weight: 550, tone: t, max: lane - 70, line: 1.2, halo: true, part: plain(m.label, b.values) });
      return;
    }
    const off = back ? -5 : 5;
    b.line(a + off, y, z - off, y, { stroke: tone(t), width: 3, dash: m.dashed ? "8 9" : undefined, draw: true });
    b.head(z - off, y, back ? Math.PI : 0, tone(t));
    b.label(m.label, (a + z) / 2, y - 8, { size: 25, weight: 550, tone: t, h: "middle", v: "bottom", max: Math.max(say[i].w + 22, 60), line: 1.2, halo: true, part: plain(m.label, b.values) });
  });
  b.used = bottom + 6;
}

/** A tree read from left to right: decisions, probabilities, recursion, classification. */
export function tree(b: Board, f: TreeFigure): void {
  const kids = new Map<string, string[]>(), byId = new Map(f.nodes.map((n) => [n.id, n]));
  const roots = f.nodes.filter((n) => !n.parent || !byId.has(n.parent) || n.parent === n.id).map((n) => n.id);
  for (const n of f.nodes) if (!roots.includes(n.id)) kids.set(n.parent!, [...(kids.get(n.parent!) ?? []), n.id]);
  const level = new Map<string, number>(), seen = new Set<string>(), leaves: string[] = [];
  const walk = (id: string, l: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    level.set(id, l);
    const below = kids.get(id) ?? [];
    if (!below.length) leaves.push(id);
    below.forEach((k) => walk(k, l + 1));
  };
  roots.forEach((id) => walk(id, 0));
  const depth = Math.max(...level.values()) + 1, col = b.w / depth, max = Math.min(300, col * 0.62);
  const style = { size: 27, weight: 600, max: max - 32, line: 1.2, h: "middle" as const };
  const sizes = new Map(f.nodes.map((n) => {
    const m = b.measure(n.label, style);
    return [n.id, { w: Math.max(76, m.w + 36), h: Math.max(56, m.h + 26) }];
  }));
  const tall = Math.max(...[...sizes.values()].map((s) => s.h));
  const pitch = Math.min(tall + 44, b.h / leaves.length);
  const y = new Map<string, number>();
  leaves.forEach((id, i) => y.set(id, pitch * (i + 0.5)));
  const settle = (id: string): number => {
    const below = kids.get(id) ?? [];
    if (below.length) y.set(id, below.map(settle).reduce((s, v) => s + v, 0) / below.length);
    return y.get(id)!;
  };
  roots.forEach(settle);
  // Every column is as wide as its widest box; the rest is shared by the branches.
  const wide = Array.from({ length: depth }, (_, l) => Math.max(...f.nodes.filter((n) => level.get(n.id) === l).map((n) => sizes.get(n.id)!.w)));
  const branch = depth > 1 ? Math.min(300, (b.w - wide.reduce((s, w) => s + w, 0)) / (depth - 1)) : 0;
  const left = wide.map((_, l) => wide.slice(0, l).reduce((s, w) => s + w, 0) + branch * l);
  const box = (id: string): Box => {
    const s = sizes.get(id)!;
    return { x: left[level.get(id)!], y: y.get(id)! - s.h / 2, w: s.w, h: s.h };
  };
  for (const n of f.nodes) b.taken.push(box(n.id));
  for (let l = 0; l < depth; l++) {
    b.next();
    for (const n of f.nodes.filter((x) => level.get(x.id) === l)) {
      const at = box(n.id), t = n.tone;
      if (l > 0) {
        const p = box(n.parent!), x1 = p.x + p.w, x2 = at.x, y1 = p.y + p.h / 2, y2 = at.y + at.h / 2, bend = (x2 - x1) * 0.45;
        b.path(`M${x1} ${r(y1)}C${r(x1 + bend)} ${r(y1)} ${r(x2 - bend)} ${r(y2)} ${x2} ${r(y2)}`, { stroke: t && t !== "ink" ? tone(t) : "var(--s-wire)", width: 3, draw: true });
        if (n.edge) b.label(n.edge, x1 + (x2 - x1) * 0.55, (y1 + (y2 - y1) * 0.62), { size: 24, weight: 600, tone: t && t !== "grey" ? t : "muted", h: "middle", halo: true, max: branch - 20 });
      }
      b.rect(at, { stroke: t && t !== "ink" ? tone(t) : "var(--s-rule)", fill: t && t !== "ink" ? wash(t) : "var(--s-paper)", width: 2.5, radius: 10, part: plain(n.label, b.values) });
      b.label(n.label, at.x + at.w / 2, at.y + at.h / 2, { ...style, tone: t && t !== "grey" ? t : "ink", hold: false });
    }
  }
  b.used = pitch * leaves.length;
}
