// Where everything in a skill tree goes. It grows from the ground up: what needs nothing stands on the ground, each
// skill above what it needs, and the goal at the top. No randomness: the same tree always grows the same way.
//
// 1. Rows by level, with a waypoint on every row a long branch passes, so it finds its own lane.
// 2. The order within a row: each skill near what it is connected to, whichever try crosses least.
// 3. Places: as close to their neighbours as the labels allow (solved exactly, row by row).
// 4. Branches: a line of points with a thickness, thicker the more grows out of them, as real ones are.

import type { TreeSkill } from "../api";
import { wrap } from "../map/arrange";

export interface Point { x: number; y: number }
export interface Bud extends Point {
  id: string;
  lines: string[];
  /** Which side of the dot its name stands on. */
  side: -1 | 1;
  w: number;
  r: number;
}
export interface Leaf extends Point { turn: number; size: number }
export interface Branch {
  id: string;
  /** Skill ids; `from` null is the ground. */
  from: string | null;
  to: string;
  /** The middle, and the outline around it. */
  line: string;
  shape: string;
  leaves: Leaf[];
}
export interface Grown { buds: Map<string, Bud>; branches: Branch[]; ground: string; box: { x: number; y: number; w: number; h: number } }

export const DOT = 13, GOAL_DOT = 21, LINE = 20;
const ROW = 132, STEM = 58;
const GAP = 60; // between a name and its neighbour
const LANE = 30; // what a passing branch keeps free
const LABEL_GAP = 11;
const LABEL_CHARS = 15;
const SWEEPS = 12, SETTLES = 40;
const MARGIN = 26;
const STEPS = 26; // points along each stretch of a branch

/** A number in [0, 1) that belongs to a name: the small irregularities of something that grew. */
export function chance(name: string, n = 0): number {
  let h = 2166136261 ^ n;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

interface Node { id: string; row: number; skill: TreeSkill | null; left: number; right: number; x: number; down: Node[]; up: Node[] }

/** Places for one row, in order, as near to where each wants to be as the gaps allow (pool adjacent violators). */
export function settle(wants: readonly number[], gaps: readonly number[]): number[] {
  const offset: number[] = [];
  gaps.forEach((g, i) => (offset[i + 1] = (offset[i] ?? 0) + g));
  const blocks: { sum: number; n: number }[] = [];
  wants.forEach((w, i) => {
    blocks.push({ sum: w - (offset[i] ?? 0), n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
      const last = blocks.pop()!;
      blocks[blocks.length - 1].sum += last.sum;
      blocks[blocks.length - 1].n += last.n;
    }
  });
  return blocks.flatMap((b) => Array<number>(b.n).fill(b.sum / b.n)).map((x, i) => x + (offset[i] ?? 0));
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function crossings(rows: readonly Node[][]): number {
  let n = 0;
  for (const row of rows.slice(1)) {
    const at = new Map(rows[row[0].row - 1].map((m, i) => [m, i]));
    const ends = row.flatMap((m, i) => m.down.map((d) => [i, at.get(d)!] as const));
    for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) if ((ends[a][0] - ends[b][0]) * (ends[a][1] - ends[b][1]) < 0) n++;
  }
  return n;
}

export function grow(skills: readonly TreeSkill[], measure: (text: string) => number): Grown {
  const top = Math.max(...skills.map((s) => s.level));
  const rows: Node[][] = Array.from({ length: top + 1 }, () => []);
  const node = (id: string, row: number, skill: TreeSkill | null): Node => {
    const made: Node = { id, row, skill, left: LANE / 2, right: LANE / 2, x: 0, down: [], up: [] };
    rows[row].push(made);
    return made;
  };
  const of = new Map(skills.map((s) => [s.id, node(s.id, s.level, s)]));
  const way = new Map<string, Node[]>(); // "from to": every node the branch passes, both ends included
  for (const s of skills) {
    for (const need of s.needs) {
      const from = of.get(need)!, to = of.get(s.id)!, path = [from];
      for (let r = from.row + 1; r < to.row; r++) path.push(node(`${need} ${s.id} ${r}`, r, null));
      path.push(to);
      path.slice(1).forEach((n, i) => {
        n.down.push(path[i]);
        path[i].up.push(n);
      });
      way.set(`${need} ${s.id}`, path);
    }
  }

  // The order within each row.
  const at = new Map<Node, number>();
  const index = () => rows.forEach((row) => row.forEach((n, i) => at.set(n, (i + 0.5) / row.length)));
  index();
  let best = rows.map((r) => [...r]), least = crossings(rows);
  for (let sweep = 0; sweep < SWEEPS && least > 0; sweep++) {
    const up = sweep % 2 === 0;
    for (const row of up ? rows : [...rows].reverse()) {
      const pull = new Map(row.map((n) => [n, (up ? n.down : n.up).length ? mean((up ? n.down : n.up).map((m) => at.get(m)!)) : at.get(n)!]));
      row.sort((a, b) => pull.get(a)! - pull.get(b)!);
      row.forEach((n, i) => at.set(n, (i + 0.5) / row.length));
    }
    const now = crossings(rows);
    if (now < least) [best, least] = [rows.map((r) => [...r]), now];
  }
  best.forEach((row, i) => (rows[i] = row));

  // Names stand on the outside: left in the left half, right in the right half.
  const buds = new Map<string, Bud>();
  for (const row of rows) {
    const named = row.filter((n) => n.skill);
    named.forEach((n, i) => {
      const goal = n.row === top, r = goal ? GOAL_DOT : DOT, lines = wrap(n.skill!.name, goal ? 22 : LABEL_CHARS);
      const w = Math.max(...lines.map(measure)) * (goal ? 1.25 : 1) + LABEL_GAP, side = i < named.length / 2 && named.length > 1 ? -1 : 1;
      const own = goal ? w / 2 : r + 4; // the goal's name stands above it
      n.left = goal ? own : side < 0 ? r + w : own;
      n.right = goal ? own : side > 0 ? r + w : own;
      buds.set(n.id, { id: n.id, lines, side, w, r, x: 0, y: 0 });
    });
  }
  const gaps = rows.map((row) => row.slice(1).map((n, i) => row[i].right + n.left + GAP));
  rows.forEach((row, r) => settle(row.map(() => 0), gaps[r]).forEach((x, i) => (row[i].x = x)));
  for (let k = 0; k < SETTLES; k++) {
    for (const [r, row] of (k % 2 ? [...rows].reverse() : rows).map((row) => [row[0].row, row] as const)) {
      settle(row.map((n) => (n.down.length + n.up.length ? mean([...n.down, ...n.up].map((m) => m.x)) : n.x)), gaps[r]).forEach((x, i) => (row[i].x = x));
    }
  }

  const y = (n: Node) => -n.row * ROW - (n.row === top ? 14 : 0) + (n.row > 0 && n.row < top ? Math.round((chance(n.id) - 0.5) * 34) : 0);
  for (const n of of.values()) Object.assign(buds.get(n.id)!, { x: Math.round(n.x), y: y(n) });

  // How much grows out of a skill decides how thick it is there.
  const above = new Map<string, Set<string>>();
  for (const s of [...skills].reverse()) {
    const mine = above.get(s.id) ?? new Set<string>();
    above.set(s.id, mine);
    for (const need of s.needs) {
      const theirs = above.get(need) ?? new Set<string>();
      for (const id of [s.id, ...mine]) theirs.add(id);
      above.set(need, theirs);
    }
  }
  const girth = (id: string) => 2.2 + 1.75 * Math.sqrt(above.get(id)?.size ?? 0);

  const branches: Branch[] = [];
  for (const [key, path] of way) {
    const [from, to] = [path[0], path[path.length - 1]].map((n) => buds.get(n.id)!);
    const share = Math.max(1, above.get(from.id) ? skills.filter((s) => s.needs.includes(from.id)).length : 1);
    const stops: Point[] = [{ x: from.x, y: from.y - from.r * 0.7 }, ...path.slice(1, -1).map((n) => ({ x: n.x, y: y(n) })), { x: to.x, y: to.y + to.r * 0.7 }];
    branches.push({ id: key, from: from.id, to: to.id, ...limb(key, stops, Math.max(2, girth(from.id) / Math.sqrt(share) + 0.8), Math.max(1.6, girth(to.id) * 0.62)) });
  }
  for (const n of rows[0].filter((m) => m.skill)) {
    const b = buds.get(n.id)!, lean = (chance(n.id, 7) - 0.5) * 26;
    branches.unshift({ id: `ground ${n.id}`, from: null, to: n.id, ...limb(`ground ${n.id}`, [{ x: b.x + lean, y: STEM + 2 }, { x: b.x, y: b.y + b.r * 0.7 }], girth(n.id) * 1.9, girth(n.id), false) });
  }

  const sides = [...buds.values()].map((b) => (b.y === Math.min(...[...buds.values()].map((o) => o.y)) ? [b.x - b.w / 2, b.x + b.w / 2] : b.side < 0 ? [b.x - b.r - b.w, b.x + b.r] : [b.x - b.r, b.x + b.r + b.w]));
  const lanes = rows.flat().filter((n) => !n.skill).map((n) => [n.x - LANE / 2, n.x + LANE / 2]);
  const x0 = Math.min(...[...sides, ...lanes].map((s) => s[0])) - MARGIN, x1 = Math.max(...[...sides, ...lanes].map((s) => s[1])) + MARGIN;
  const goal = [...buds.values()].reduce((a, b) => (b.y < a.y ? b : a));
  const y0 = goal.y - goal.r * 2.1 - goal.lines.length * LINE * 1.25 - MARGIN;
  return { buds, branches, ground: soil(x0 + 12, x1 - 12), box: { x: x0, y: y0, w: x1 - x0, h: STEM + 26 - y0 } };
}

const f = (n: number) => n.toFixed(1);

/** A branch through some points, straight up at each of them, thinning from `w0` to `w1`. */
function limb(name: string, stops: readonly Point[], w0: number, w1: number, leafy = true): Pick<Branch, "line" | "shape" | "leaves"> {
  const pts: (Point & { nx: number; ny: number })[] = [];
  let line = `M${f(stops[0].x)} ${f(stops[0].y)}`, length = 0;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], d = stops[i], reach = (a.y - d.y) * 0.5, sway = (chance(name, i) - 0.5) * 14;
    const b = { x: a.x + sway, y: a.y - reach }, c = { x: d.x - sway * 0.6, y: d.y + reach };
    line += `C${f(b.x)} ${f(b.y)} ${f(c.x)} ${f(c.y)} ${f(d.x)} ${f(d.y)}`;
    for (let k = i === 1 ? 0 : 1; k <= STEPS; k++) {
      const t = k / STEPS, u = 1 - t;
      const x = u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x, py = u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y;
      const dx = 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x), dy = 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y);
      const n = Math.hypot(dx, dy) || 1, was = pts[pts.length - 1];
      if (was) length += Math.hypot(x - was.x, py - was.y);
      pts.push({ x, y: py, nx: -dy / n, ny: dx / n });
    }
  }
  const wide = (i: number) => (w0 + (w1 - w0) * (i / (pts.length - 1)) ** (leafy ? 0.8 : 0.42)) / 2;
  const edge = (s: 1 | -1) => pts.map((p, i) => `${f(p.x + s * p.nx * wide(i))} ${f(p.y + s * p.ny * wide(i))}`);
  const leaves: Leaf[] = [];
  const count = leafy ? Math.min(7, Math.max(3, Math.round(length / 42))) : 0;
  for (let i = 0; i < count; i++) {
    const at = Math.round((0.17 + (0.64 * (i + 0.3 + chance(name, 20 + i) * 0.5)) / count) * (pts.length - 1)), p = pts[at], s = (i + (chance(name, 3) > 0.5 ? 1 : 0)) % 2 ? 1 : -1;
    leaves.push({ x: p.x + s * p.nx * wide(at), y: p.y + s * p.ny * wide(at), size: 0.95 + chance(name, 40 + i) * 0.55,
                  turn: (Math.atan2(s * p.ny, s * p.nx) * 180) / Math.PI - s * (22 + chance(name, 30 + i) * 26) });
  }
  return { line, shape: `M${edge(1).join("L")}L${edge(-1).reverse().join("L")}Z`, leaves };
}

/** The ground: one line of a pen, not quite straight. */
function soil(x0: number, x1: number): string {
  const steps = Math.max(4, Math.round((x1 - x0) / 120));
  let d = `M${f(x0)} ${f(STEM + 3)}`;
  for (let i = 1; i <= steps; i++) {
    const x = x0 + ((x1 - x0) * i) / steps, w = (x1 - x0) / steps;
    d += `S${f(x - w * 0.45)} ${f(STEM + (chance("soil", i) - 0.5) * 7)} ${f(x)} ${f(STEM + (chance("soil", i + 50) - 0.5) * 5)}`;
  }
  return d;
}
