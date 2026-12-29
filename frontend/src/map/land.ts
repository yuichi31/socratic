// Where everything on the map stands. It is a sculpture garden: every topic and every skill tree has a round plot with
// its sculpture in the middle and its ideas in a ring round it. Plots lie near the ones they share ideas with and beside
// the others in their folder. How it is looked at, from above or walking round, is view.ts.
//
// No randomness: the same knowledge gives the same map, whichever way it is turned.

import type { Folder, KnowledgeMapData, MapConcept, SkillTreeData, TreeSkill } from "../api";
import { wrap } from "../ui/wrap";

export interface Point { x: number; y: number }
export interface Bead extends Point {
  id: string;
  lines: string[];
  tier: MapConcept["tier"];
  /** How full it is, 0 to 1. */
  ink: number;
  shared: boolean;
  /** Which plots it belongs to. It stands on the first. */
  isles: number[];
}
export interface Isle extends Point { id: string; title: string; color: number | null; beads: string[]; r: number; /** 0 to 1. */ known: number }
export interface Sprout extends Point { key: string; id: string; skill: TreeSkill; lines: string[]; goal: boolean; next: boolean }
export interface Grove extends Point { id: string; tree: SkillTreeData; color: number | null; sprouts: Sprout[]; r: number; known: number }
export interface Root { sprout: string; bead: string }
/** Two plots with ideas in common, and how many. */
export interface Tie { a: number; b: number; count: number }

export interface Land {
  beads: Map<string, Bead>;
  isles: Isle[];
  groves: Grove[];
  roots: Root[];
  ties: Tie[];
  /** How much of everything is known, 0 to 1. */
  known: number;
  box: { x: number; y: number; w: number; h: number };
}

export const BEAD = 13; // radius
export const LINE = 18; // of a label
export const TOP = 14; // how high a plot is
export const STATUE = 128; // half the height of a sculpture
const LABEL_CHARS = 15;
const FIRST_RING = 128, NEXT_RING = 74, APART = 98; // from idea to idea
const SHORE = 44; // from the last ring to the edge
const TURNS = 36;
const DEEP = 1.3; // further apart from front to back: there the sculptures stand before each other, and a name goes in between

const has = (s: TreeSkill) => s.tier === "growing" || s.tier === "solid";
/** What a topic comes to, from its ideas. */
const share = (concepts: readonly MapConcept[]) => (concepts.length ? concepts.reduce((sum, c) => sum + (c.tier === "solid" ? 1 : c.attempts ? c.score / 100 : 0), 0) / concepts.length : 0);

/** Places in rings round the middle, the inner one first. */
export function rings(n: number): { seats: Point[]; r: number } {
  const seats: Point[] = [];
  let ring = FIRST_RING, last = FIRST_RING;
  for (let left = n; left > 0; ring += NEXT_RING) {
    const room = Math.floor((2 * Math.PI * ring) / APART), here = Math.min(left, room), start = ring === FIRST_RING ? 0 : Math.PI / room;
    for (let i = 0; i < here; i++) { const a = start + (2 * Math.PI * i) / here; seats.push({ x: Math.sin(a) * ring, y: Math.cos(a) * ring }); }
    left -= here;
    last = ring;
  }
  return { seats, r: last + SHORE };
}

interface Disc extends Point { r: number; folder: string | null; seats: Point[] }

export function layOut(map: KnowledgeMapData, trees: readonly SkillTreeData[], folders: readonly Folder[]): Land {
  const folderOf = new Map(folders.flatMap((f) => f.items.map((id) => [id, f] as const))), concept = new Map(map.concepts.map((c) => [c.id, c]));
  const homes = new Map(map.concepts.map((c) => [c.id, map.topics.flatMap((t, i) => (t.concepts.includes(c.id) ? [i] : []))]));
  const standing = map.topics.map((t, i) => t.concepts.filter((id) => homes.get(id)?.[0] === i)); // an idea of two topics stands on the first
  const skills = trees.map((t) => t.skills.slice(0, -1)), count = map.topics.length;

  // --- plots find their places ---
  const discs: Disc[] = [
    ...map.topics.map((t, i) => ({ x: 0, y: 0, ...rings(standing[i].length), folder: folderOf.get(t.project_id)?.folder_id ?? null })),
    ...trees.map((t, i) => ({ x: 0, y: 0, ...rings(skills[i].length), folder: folderOf.get(t.tree_id)?.folder_id ?? null })),
  ];
  const near: number[][] = discs.map((a, i) => discs.map((b, j): number => (i !== j && a.folder !== null && a.folder === b.folder ? 1.05 : 1.16))), pull = discs.map(() => discs.map(() => 0)), shared = new Map<string, number>();
  const tie = (i: number, j: number, to: number, by: number) => {
    if (i === j) return;
    near[i][j] = near[j][i] = Math.min(near[i][j], to);
    pull[i][j] = pull[j][i] = Math.max(pull[i][j], by);
  };
  const share2 = (i: number, j: number) => { if (i !== j) { const key = i < j ? `${i} ${j}` : `${j} ${i}`; shared.set(key, (shared.get(key) ?? 0) + 1); } };
  discs.forEach((a, i) => discs.forEach((b, j) => a.folder !== null && a.folder === b.folder && tie(i, j, 1.05, 0.06)));
  for (const l of map.links) for (const i of homes.get(l.a)?.slice(0, 1) ?? []) for (const j of homes.get(l.b)?.slice(0, 1) ?? []) { tie(i, j, 1.08, 0.022); share2(i, j); }
  for (const at of homes.values()) for (const i of at) for (const j of at) if (i < j) { tie(i, j, 1.04, 0.05); share2(i, j); }
  const roots: Root[] = [];
  trees.forEach((t, n) => {
    for (const s of t.skills) for (const c of s.on_map ?? []) if (concept.has(c)) {
      roots.push({ sprout: `${t.tree_id}/${s.id}`, bead: c });
      const i = homes.get(c)![0];
      if (i !== undefined) { tie(count + n, i, 1.06, 0.03); share2(i, count + n); }
    }
  });
  // Folders first, so that what belongs together starts out together; then the big ones.
  const order = discs.map((_, i) => i).sort((a, b) => (discs[a].folder ?? "~").localeCompare(discs[b].folder ?? "~") || discs[b].r - discs[a].r);
  order.forEach((i, n) => Object.assign(discs[i], { x: Math.cos(n * 2.39996) * 250 * Math.sqrt(n), y: Math.sin(n * 2.39996) * 170 * Math.sqrt(n) }));
  for (let step = 0; step < 460; step++) {
    const cool = Math.max(0, 1 - step / 420); // at the very end only what lies on each other moves
    discs.forEach((a, i) => {
      a.x *= 1 - 0.002 * cool;
      a.y *= 1 - 0.011 * cool; // a wide map fits a screen better than a tall one
      discs.forEach((b, j) => {
        if (j <= i) return;
        const dx = b.x - a.x || 0.01, dy = (b.y - a.y) / DEEP || 0.01, d = Math.hypot(dx, dy), rest = (a.r + b.r) * near[i][j], f = d < rest ? (d - rest) * 0.5 : (d - rest) * pull[i][j] * cool;
        a.x += (dx / d) * f; a.y += (dy / d) * f;
        b.x -= (dx / d) * f; b.y -= (dy / d) * f;
      });
    });
  }

  // --- ideas in their rings, each ring turned to where what it is connected to lies ---
  const by = discs.map(() => 0), seatOf = (i: number, k: number): Point => { const p = discs[i].seats[k], c = Math.cos(by[i]), s = Math.sin(by[i]); return { x: discs[i].x + p.x * c - p.y * s, y: discs[i].y + p.x * s + p.y * c }; };
  const seat = new Map(standing.flatMap((ids, i) => ids.map((id, k) => [id, [i, k] as const] as const)));
  for (let pass = 0; pass < 3; pass++) standing.forEach((ids, i) => {
    const ties = ids.flatMap((id, k) => map.links.flatMap((l) => { const other = l.a === id ? l.b : l.b === id ? l.a : null, at = other === null ? undefined : seat.get(other); return at && at[0] !== i ? [[k, at] as const] : []; }));
    if (!ties.length) return;
    let least = Infinity, best = by[i];
    for (let a = 0; a < TURNS; a++) {
      by[i] = (a / TURNS) * 2 * Math.PI;
      const long = ties.reduce((sum, [k, at]) => { const p = seatOf(i, k), q = seatOf(at[0], at[1]); return sum + Math.hypot(p.x - q.x, p.y - q.y); }, 0);
      if (long < least - 0.5) [least, best] = [long, by[i]];
    }
    by[i] = best;
  });
  const beads = new Map([...seat].map(([id, [i, k]]): [string, Bead] => {
    const c = concept.get(id)!;
    return [id, { id, lines: wrap(c.name, LABEL_CHARS), tier: c.tier, ink: c.attempts ? Math.max(0.09, c.score / 100) : 0, shared: new Set(c.places.map((p) => p.project_id)).size > 1, isles: homes.get(id)!, ...seatOf(i, k) }];
  }));

  const isles = map.topics.map((t, i): Isle => ({ id: t.project_id, title: t.title, color: folderOf.get(t.project_id)?.color ?? null, beads: t.concepts, x: discs[i].x, y: discs[i].y, r: discs[i].r, known: share(t.concepts.map((id) => concept.get(id)!)) }));
  const groves = trees.map((tree, n): Grove => {
    const at = discs[count + n], goal = tree.skills[tree.skills.length - 1];
    const sprout = (skill: TreeSkill, p: Point): Sprout => ({ key: `${tree.tree_id}/${skill.id}`, id: skill.id, skill, lines: wrap(skill.name, LABEL_CHARS), goal: skill === goal, next: skill.id === tree.next_id, x: p.x, y: p.y });
    return { id: tree.tree_id, tree, color: folderOf.get(tree.tree_id)?.color ?? null, x: at.x, y: at.y, r: at.r, known: tree.skills.filter(has).length / Math.max(1, tree.skills.length), sprouts: [...skills[n].map((s, k) => sprout(s, seatOf(count + n, k))), ...(goal ? [sprout(goal, at)] : [])] };
  });
  const xs = discs.flatMap((d) => [d.x - d.r, d.x + d.r]), ys = discs.flatMap((d) => [d.y - d.r, d.y + d.r]), x = Math.min(0, ...xs), y = Math.min(0, ...ys);
  return { beads, isles, groves, roots, ties: [...shared].map(([key, n]) => { const [a, b] = key.split(" ").map(Number); return { a, b, count: n }; }), known: share(map.concepts), box: { x, y, w: Math.max(1, ...xs) - x, h: Math.max(1, ...ys) - y } };
}
