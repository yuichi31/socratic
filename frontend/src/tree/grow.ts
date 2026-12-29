// Where everything in a skill tree goes. It is drawn like a wiring diagram, from the ground up: what needs nothing stands on
// the ground, each skill a level above what it needs, and the goal at the top. The same tree always looks the same.
//
// 1. Rows by level, with a waypoint on every row a long branch passes, so it finds its own lane.
// 2. The order within a row: each skill near what it is connected to, whichever try crosses least.
// 3. Places: as close to their neighbours as the labels allow (solved exactly, row by row).
// 4. Wires: straight up from a skill, along a track of its own between two levels, and straight up to what it feeds.
//    The more depends on a skill, the thicker its wires.

import type { TreeSkill } from "../api";
import { wrap } from "../ui/wrap";

export interface Point { x: number; y: number }
export interface Bud extends Point {
  id: string;
  lines: string[];
  /** Which side of the dot its name stands on. */
  side: -1 | 1;
  w: number;
  r: number;
}
export interface Branch {
  id: string;
  /** Skill ids; `from` null is the ground. */
  from: string | null;
  to: string;
  line: string;
  width: number;
}
export interface Grown { buds: Map<string, Bud>; branches: Branch[]; ground: string; levels: number[]; box: { x: number; y: number; w: number; h: number } }

export const DOT = 13, GOAL_DOT = 21, LINE = 20;
const ROW = 132, STEM = 58;
const GAP = 60; // between a name and its neighbour
const LANE = 30; // what a passing branch keeps free
const LABEL_GAP = 11;
const LABEL_CHARS = 15;
const SWEEPS = 12, SETTLES = 40;
const MARGIN = 26;
const TRACKS = [40, 94] as const; // between two levels, clear of the names on both: where wires may run sideways
const TRACK_GAP = 9;
const BEND = 14; // how wide a wire turns a corner

/** A number in [0, 1) that belongs to a name: for small differences that stay the same. */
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

  const y = (n: Node) => -n.row * ROW - (n.row === top ? 14 : 0);
  for (const n of of.values()) Object.assign(buds.get(n.id)!, { x: Math.round(n.x), y: y(n) });

  // How much rests on a skill decides how thick its wires are.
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
  const width = (id: string) => Math.round((1.5 + 0.55 * Math.sqrt(above.get(id)?.size ?? 0)) * 10) / 10;

  // One track per skill between two levels, whatever of it goes on there, so no two skills share a line.
  const source = new Map<Node, string>([...way.values()].flatMap((path) => path.slice(0, -1).map((n) => [n, path[0].id] as const)));
  const track = (n: Node): number => {
    const all = [...new Set(rows[n.row].filter((m) => m.up.length).map((m) => source.get(m) ?? m.id))], at = all.indexOf(source.get(n) ?? n.id);
    return TRACKS[0] + at * Math.min(TRACK_GAP, (TRACKS[1] - TRACKS[0]) / Math.max(1, all.length - 1));
  };
  const branches: Branch[] = [];
  for (const [key, path] of way) {
    const [from, to] = [path[0], path[path.length - 1]].map((n) => buds.get(n.id)!);
    const turns: Point[] = [{ x: from.x, y: from.y - from.r }];
    path.slice(1).forEach((n, i) => {
      const was = path[i], x0 = i ? was.x : from.x, x1 = n.skill ? to.x : n.x, across = y(was) - track(was);
      turns.push({ x: x0, y: across }, { x: x1, y: across });
    });
    turns.push({ x: to.x, y: to.y + to.r });
    branches.push({ id: key, from: from.id, to: to.id, line: wire(turns), width: width(from.id) });
  }
  for (const n of rows[0].filter((m) => m.skill)) {
    const b = buds.get(n.id)!;
    branches.unshift({ id: `ground ${n.id}`, from: null, to: n.id, line: wire([{ x: b.x, y: STEM }, { x: b.x, y: b.y + b.r }]), width: width(n.id) });
  }

  const sides = [...buds.values()].map((b) => (b.y === Math.min(...[...buds.values()].map((o) => o.y)) ? [b.x - b.w / 2, b.x + b.w / 2] : b.side < 0 ? [b.x - b.r - b.w, b.x + b.r] : [b.x - b.r, b.x + b.r + b.w]));
  const lanes = rows.flat().filter((n) => !n.skill).map((n) => [n.x - LANE / 2, n.x + LANE / 2]);
  const x0 = Math.min(...[...sides, ...lanes].map((s) => s[0])) - MARGIN, x1 = Math.max(...[...sides, ...lanes].map((s) => s[1])) + MARGIN;
  const goal = [...buds.values()].reduce((a, b) => (b.y < a.y ? b : a));
  const y0 = goal.y - goal.r * 2.1 - goal.lines.length * LINE * 1.25 - MARGIN;
  return { buds, branches, ground: `M${f(x0 + 12)} ${STEM}H${f(x1 - 12)}`, levels: rows.map((row) => y(row[0])), box: { x: x0, y: y0, w: x1 - x0, h: STEM + 26 - y0 } };
}

const f = (n: number) => n.toFixed(1);

/** Straight stretches with round corners. */
function wire(turns: readonly Point[]): string {
  const at = turns.filter((p, i) => !i || Math.abs(p.x - turns[i - 1].x) > 0.5 || Math.abs(p.y - turns[i - 1].y) > 0.5);
  let line = `M${f(at[0].x)} ${f(at[0].y)}`;
  for (let i = 1; i < at.length - 1; i++) {
    const [a, b, c] = [at[i - 1], at[i], at[i + 1]];
    const room = Math.min(BEND, Math.hypot(a.x - b.x, a.y - b.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    const toward = (p: Point) => { const k = room / Math.hypot(p.x - b.x, p.y - b.y); return `${f(b.x + (p.x - b.x) * k)} ${f(b.y + (p.y - b.y) * k)}`; };
    line += `L${toward(a)}Q${f(b.x)} ${f(b.y)} ${toward(c)}`;
  }
  const end = at[at.length - 1];
  return `${line}L${f(end.x)} ${f(end.y)}`;
}
