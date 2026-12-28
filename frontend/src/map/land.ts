// Where everything on the knowledge map lies. Topics are islands, near the ones they share ideas with and beside the
// others in their folder; skill trees have a clearing of their own next to what they grow from. The land rises where the
// student knows more. All of this is on the ground: how it is looked at, flat or from the side, is view.ts.
//
// No randomness: the same knowledge gives the same map, whichever way it is turned.

import type { Folder, KnowledgeMapData, MapConcept, SkillTreeData, TreeSkill } from "../api";
import { grow } from "../tree/grow";
import { wrap } from "../ui/wrap";
import { contours, type Point } from "./contour";

export type { Point } from "./contour";

export interface Bead extends Point {
  id: string;
  lines: string[];
  /** Half of the label's width. */
  half: number;
  tier: MapConcept["tier"];
  /** How full it is, 0 to 1. */
  ink: number;
  shared: boolean;
  /** How high the land is under it. */
  ground: number;
  /** Which islands it is on. */
  isles: number[];
}
export interface Plate { top: number; bottom: number; step: 0 | 1 | 2; rings: Point[][] }
/** `sign`: where its name stands: at which shore, and how far along. */
export interface Isle extends Point { id: string; title: string; sign: { side: "above" | "below"; along: number }; color: number | null; plates: Plate[]; beads: string[]; size: number }
export interface Shelf extends Point { id: string; name: string; color: number; rings: Point[][] }

/** A skill on the map: `x` along the page, `up` from the foot of its tree. */
export interface Sprout { key: string; id: string; skill: TreeSkill; x: number; up: number; lines: string[]; half: number; goal: boolean; next: boolean; turn: number }
export interface Limb { from: Sprout | null; to: Sprout; bend: number; width: number; state: "grown" | "open" | "bare"; leaves: number }
export interface Grove extends Point { id: string; tree: SkillTreeData; color: number | null; sprouts: Sprout[]; limbs: Limb[]; tall: number; wide: number; plates: Plate[] }
export interface Root { sprout: string; bead: string }

export interface Land {
  beads: Map<string, Bead>;
  isles: Isle[];
  shelves: Shelf[];
  groves: Grove[];
  /** Neighbours in the order they are taught. */
  threads: [string, string][];
  roots: Root[];
  /** One line from a tree to every island it grows from: the roots seen from far away. */
  ropes: { grove: number; bead: string }[];
  box: { x: number; y: number; w: number; h: number };
}

export const BEAD = 12; // radius
export const LINE = 18; // of a label
const LABEL_CHARS = 15;
const SPACE = { x: 104, y: 78 }; // between beads on an island, so that most names fit
const TREE_SCALE = 0.52; // a tree on the map, compared with its own screen
const STEPS = 320;
const TOPS = [11, 24, 40]; // heights of the land: met, getting there, solid
const COAST = { x: 86, y: 70 }, RISE = { x: 64, y: 55 }, PEAK = { x: 47, y: 41 };

interface Disc extends Point { r: number; folder: string | null; seats: Point[] }

export function layOut(map: KnowledgeMapData, trees: readonly SkillTreeData[], folders: readonly Folder[], measure: (text: string) => number): Land {
  const folderOf = new Map(folders.flatMap((f) => f.items.map((id) => [id, f] as const)));
  const homes = new Map(map.concepts.map((c) => [c.id, map.topics.flatMap((t, i) => (t.concepts.includes(c.id) ? [i] : []))]));
  const known = new Set(map.concepts.map((c) => c.id));

  // --- islands and clearings, as discs that find their places ---
  const plans = trees.map((t) => grow(t.skills, measure));
  const discs: Disc[] = [
    ...map.topics.map((t) => ({ x: 0, y: 0, r: 50 * Math.sqrt(t.concepts.length) + 34, folder: folderOf.get(t.project_id)?.folder_id ?? null, seats: [] })),
    ...plans.map((p, i) => ({ x: 0, y: 0, r: (Math.hypot(p.box.w * 0.82, p.box.h) / 2) * TREE_SCALE * 0.92, folder: folderOf.get(trees[i].tree_id)?.folder_id ?? null, seats: [] })),
  ];
  const near: number[][] = discs.map((a, i) => discs.map((b, j) => (i !== j && a.folder !== null && a.folder === b.folder ? 1.06 : 1.2)));
  const pull = discs.map(() => discs.map(() => 0));
  const tie = (i: number, j: number, to: number, by: number) => {
    if (i === j) return;
    near[i][j] = near[j][i] = Math.min(near[i][j], to);
    pull[i][j] = pull[j][i] = Math.max(pull[i][j], by);
  };
  discs.forEach((a, i) => discs.forEach((b, j) => a.folder !== null && a.folder === b.folder && tie(i, j, 1.06, 0.05)));
  for (const l of map.links) for (const i of homes.get(l.a) ?? []) for (const j of homes.get(l.b) ?? []) tie(i, j, 1.12, 0.022);
  for (const at of homes.values()) for (const i of at) for (const j of at) tie(i, j, 0.98, 0.06);
  trees.forEach((t, n) => {
    const count = new Map<number, number>();
    for (const s of t.skills) for (const c of s.on_map ?? []) for (const i of homes.get(c) ?? []) count.set(i, (count.get(i) ?? 0) + 1);
    for (const i of count.keys()) tie(map.topics.length + n, i, 1.08, 0.03);
  });
  // Folders first, so that what belongs together starts out together; then what is connected.
  const order = discs.map((_, i) => i).sort((a, b) => (discs[a].folder ?? "~").localeCompare(discs[b].folder ?? "~") || discs[b].r - discs[a].r);
  order.forEach((i, n) => Object.assign(discs[i], { x: Math.cos(n * 2.39996) * 250 * Math.sqrt(n), y: Math.sin(n * 2.39996) * 170 * Math.sqrt(n) }));
  for (let step = 0; step < 420; step++) {
    const cool = 1 - step / 480;
    discs.forEach((a, i) => {
      a.x *= 0.998;
      a.y *= 0.989; // a wide map fits a screen better than a tall one
      discs.forEach((b, j) => {
        if (j <= i) return;
        const dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01, d = Math.hypot(dx, dy), rest = (a.r + b.r) * near[i][j];
        const f = d < rest ? (d - rest) * 0.5 : (d - rest) * pull[i][j] * cool;
        a.x += (dx / d) * f; a.y += (dy / d) * f;
        b.x -= (dx / d) * f; b.y -= (dy / d) * f;
      });
    });
  }

  // --- ideas on their islands: along a spiral, in the order they are taught ---
  const seats = map.topics.map((t, i) => t.concepts.map((_, k): Point => {
    const n = t.concepts.length, u = Math.sqrt((k + 0.3) / n), turn = u * (0.5 + n / 8) * 2 * Math.PI;
    return { x: Math.cos(turn) * discs[i].r * 0.74 * u, y: Math.sin(turn) * discs[i].r * 0.62 * u };
  }));
  // Turn each island so that what is connected lies on the side it is connected to.
  const angle = map.topics.map(() => ({ by: 0, flip: 1 }));
  const seatOf = (i: number, k: number): Point => {
    const { by, flip } = angle[i], p = seats[i][k], c = Math.cos(by), s = Math.sin(by);
    return { x: discs[i].x + (p.x * c - p.y * s) * flip, y: discs[i].y + p.x * s + p.y * c };
  };
  const seatsOf = (id: string) => (homes.get(id) ?? []).map((i) => [i, map.topics[i].concepts.indexOf(id)] as const);
  for (let pass = 0; pass < 4; pass++) {
    map.topics.forEach((t, i) => {
      const ties = t.concepts.flatMap((id, k) => [
        ...map.links.flatMap((l) => (l.a === id || l.b === id ? seatsOf(l.a === id ? l.b : l.a).filter(([j]) => j !== i).map(([j, m]) => [k, j, m] as const) : [])),
        ...seatsOf(id).filter(([j]) => j !== i).map(([j, m]) => [k, j, m] as const),
      ]);
      if (!ties.length) return;
      let least = Infinity, best = angle[i];
      for (const flip of [1, -1]) for (let a = 0; a < 24; a++) {
        angle[i] = { by: (a / 24) * 2 * Math.PI, flip };
        const length = ties.reduce((sum, [k, j, m]) => { const p = seatOf(i, k), q = seatOf(j, m); return sum + Math.hypot(p.x - q.x, p.y - q.y); }, 0);
        if (length < least - 0.5) [least, best] = [length, angle[i]];
      }
      angle[i] = best;
    });
  }
  const beads = new Map<string, Bead>(map.concepts.map((c) => {
    const at = seatsOf(c.id).map(([i, k]) => seatOf(i, k)), lines = wrap(c.name, LABEL_CHARS);
    return [c.id, {
      id: c.id, lines, half: Math.max(...lines.map(measure)) / 2, tier: c.tier, ink: c.attempts ? Math.max(0.09, c.score / 100) : 0,
      shared: new Set(c.places.map((p) => p.project_id)).size > 1, ground: TOPS[0], isles: homes.get(c.id) ?? [],
      x: at.reduce((s, p) => s + p.x, 0) / (at.length || 1), y: at.reduce((s, p) => s + p.y, 0) / (at.length || 1),
    }];
  }));
  const threads = map.topics.flatMap((t) => t.concepts.slice(1).map((id, k): [string, string] => [t.concepts[k], id]));
  const all = [...beads.values()];
  for (let step = 0; step < STEPS; step++) {
    const cool = 1 - step / STEPS;
    for (const [p, q] of threads) spring(beads.get(p)!, beads.get(q)!, 88, 0.08 * cool);
    for (const b of all) {
      for (const i of b.isles) {
        b.x += ((discs[i].x - b.x) * 0.014 * cool) / b.isles.length;
        b.y += ((discs[i].y - b.y) * 0.014 * cool) / b.isles.length;
      }
      discs.forEach((d, i) => { // and off everything that isn't theirs
        if (b.isles.includes(i)) return;
        const dx = b.x - d.x, dy = b.y - d.y, far = Math.hypot(dx, dy) || 1, out = d.r * 0.98;
        if (far < out) { b.x += (dx / far) * (out - far) * 0.3; b.y += (dy / far) * (out - far) * 0.3; }
      });
    }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) apart(all[i], all[j]);
  }

  // --- the land ---
  const isles = map.topics.map((t, i): Isle => {
    const mine = t.concepts.map((id) => beads.get(id)!), others = all.filter((b) => !b.isles.includes(i));
    const between = t.concepts.slice(1).flatMap((id, k) => { const a = beads.get(t.concepts[k])!, b = mine[k + 1]; return b.id === id ? [mid(a, b)] : []; });
    const water = others.map((p) => ({ ...p, ...COAST, w: -1.05 }));
    const grown = mine.filter((b) => b.tier === "growing" || b.tier === "solid"), solid = mine.filter((b) => b.tier === "solid");
    const low = (set: Bead[]) => mine.filter((b) => !set.includes(b)).map((p) => ({ ...p, x: p.x, y: p.y, rx: 46, ry: 42, w: -1.4 }));
    const hill = (set: Bead[], size: { x: number; y: number }) => set.length ? contours([...set.map((p) => blob(p, size, 1)), ...low(set), ...water.map((p) => blob(p, COAST, -1.05))]) : [];
    const plates: Plate[] = [
      { top: TOPS[0], bottom: 0, step: 0 as const, rings: contours([...mine.map((p) => blob(p, COAST, 1)), ...between.map((p) => blob(p, COAST, 0.6)), ...water.map((p) => blob(p, COAST, -1.05))]) },
      { top: TOPS[1], bottom: TOPS[0], step: 1 as const, rings: hill(grown, RISE) },
      { top: TOPS[2], bottom: TOPS[1], step: 2 as const, rings: hill(solid, PEAK) },
    ].filter((p) => p.rings.length > 0);
    for (const b of mine) b.ground = Math.max(b.ground, TOPS[b.tier === "solid" ? 2 : b.tier === "growing" ? 1 : 0]);
    return { id: t.project_id, title: t.title, color: folderOf.get(t.project_id)?.color ?? null, plates, beads: t.concepts, sign: { side: "above", along: 0.5 }, x: middle(mine.map((b) => b.x)), y: middle(mine.map((b) => b.y)), size: discs[i].r };
  });

  // Its name goes above it or below, wherever it covers the least of the others.
  const signs: { x: number; y: number }[] = [];
  isles.forEach((isle, i) => {
    const rim = isle.plates[0]?.rings.flat() ?? [], w = Math.max(60, measure(isle.title) * 1.2);
    if (!rim.length) return;
    const x0 = Math.min(...rim.map((p) => p.x)), x1 = Math.max(...rim.map((p) => p.x)), y0 = Math.min(...rim.map((p) => p.y)), y1 = Math.max(...rim.map((p) => p.y));
    let least = Infinity;
    for (const side of ["above", "below"] as const) for (const along of [0.5, 0.25, 0.75]) {
      const x = x0 + (x1 - x0) * along, y = side === "above" ? y0 - 14 : y1 + 14;
      const cost = all.filter((b) => !b.isles.includes(i) || b.isles.length > 1).reduce((n, b) => n + Number(Math.abs(b.x - x) < w / 2 + 60 && Math.abs(b.y - y) < 58), 0) * 3
        + signs.reduce((n, s) => n + Number(Math.abs(s.x - x) < w && Math.abs(s.y - y) < 34), 0) * 6 + (side === "below" ? 1.5 : 0) + (along === 0.5 ? 0 : 0.8);
      if (cost < least) { least = cost; isle.sign = { side, along }; signs[i] = { x, y }; }
    }
  });

  // --- trees ---
  const roots: Root[] = [];
  const groves = trees.map((tree, n): Grove => {
    const disc = discs[map.topics.length + n], plan = plans[n], cx = plan.box.x + plan.box.w / 2, s = TREE_SCALE;
    const foot = disc.y + (plan.box.h / 2 - 40) * s, top = tree.skills[tree.skills.length - 1];
    const sprouts = new Map(tree.skills.map((skill, k): [string, Sprout] => {
      const b = plan.buds.get(skill.id)!, key = `${tree.tree_id}/${skill.id}`;
      for (const c of skill.on_map ?? []) if (known.has(c)) roots.push({ sprout: key, bead: c });
      return [skill.id, { key, id: skill.id, skill, x: (b.x - cx) * s, up: (58 - b.y) * s, lines: wrap(skill.name, skill === top ? 24 : LABEL_CHARS), half: Math.max(...wrap(skill.name, LABEL_CHARS).map(measure)) / 2, goal: skill === top, next: skill.id === tree.next_id, turn: ((k * 2.39996) % (2 * Math.PI)) - Math.PI }];
    }));
    const has = (skill: TreeSkill | undefined) => skill?.tier === "growing" || skill?.tier === "solid";
    const over = new Map(tree.skills.map((x) => [x.id, tree.skills.filter((o) => o.needs.includes(x.id)).length]));
    const limbs = tree.skills.flatMap((skill): Limb[] => {
      const to = sprouts.get(skill.id)!, state = (from: TreeSkill | undefined): Limb["state"] => (!from || has(from) ? (has(skill) ? "grown" : "open") : "bare");
      return skill.needs.length
        ? skill.needs.map((id, k) => ({ from: sprouts.get(id)!, to, bend: (k % 2 ? 1 : -1) * 6, width: 2 + 0.9 * Math.sqrt(over.get(skill.id) ?? 0), state: state(sprouts.get(id)!.skill), leaves: skill.tier === "solid" ? 3 : 0 }))
        : [{ from: null, to, bend: 3, width: 3.4 + Math.sqrt(over.get(skill.id) ?? 0), state: state(undefined), leaves: 0 }];
    });
    const flat = [...sprouts.values()].map((p) => ({ x: disc.x + p.x, y: foot - p.up }));
    return {
      id: tree.tree_id, tree, color: folderOf.get(tree.tree_id)?.color ?? null, x: disc.x, y: foot, sprouts: [...sprouts.values()], limbs,
      tall: Math.max(...[...sprouts.values()].map((p) => p.up)), wide: plan.box.w * s,
      plates: [{ top: TOPS[0], bottom: 0, step: 0, rings: contours([...flat, ...flat.slice(1).map((p, i) => mid(p, flat[i])), { x: disc.x, y: foot - 12 }].map((p) => blob(p, { x: 78, y: 62 }, 1)).concat(all.map((p) => blob(p, COAST, -1)))) }],
    };
  });

  const ropes = groves.flatMap((g, grove) => {
    const nearest = new Map<number, Bead>();
    for (const r of roots) {
      const b = beads.get(r.bead)!, i = b.isles[0], was = nearest.get(i);
      if (r.sprout.startsWith(`${g.id}/`) && (!was || Math.hypot(b.x - g.x, b.y - g.y) < Math.hypot(was.x - g.x, was.y - g.y))) nearest.set(i, b);
    }
    return [...nearest.values()].map((b) => ({ grove, bead: b.id }));
  });

  // --- folders: shallow water around what is in them ---
  const shelves = folders.flatMap((f): Shelf[] => {
    const at = [
      ...isles.filter((i) => f.items.includes(i.id)).flatMap((i) => i.beads.map((b) => beads.get(b)!)),
      ...groves.filter((g) => f.items.includes(g.id)).flatMap((g) => g.sprouts.map((p) => ({ x: g.x + p.x, y: g.y - p.up }))),
    ];
    if (!at.length) return [];
    const outside = [...isles.filter((i) => !f.items.includes(i.id)).flatMap((i) => i.beads.map((b) => beads.get(b)!)), ...groves.filter((g) => !f.items.includes(g.id)).flatMap((g) => g.sprouts.map((p) => ({ x: g.x + p.x, y: g.y - p.up })))];
    const rings = contours([...at.map((p) => blob(p, { x: 168, y: 150 }, 1)), ...outside.map((p) => blob(p, { x: 120, y: 104 }, -1.2))], 18);
    const low = rings.flat().reduce((a, b) => (b.y > a.y ? b : a), rings[0]?.[0] ?? at[0]);
    return [{ id: f.folder_id, name: f.name, color: f.color, rings, x: middle(rings.flat().map((p) => p.x)), y: low.y }];
  });

  const edge = [...isles, ...groves].flatMap((i) => i.plates.flatMap((p) => p.rings.flat())).concat(shelves.flatMap((s) => s.rings.flat()));
  const xs = edge.map((p) => p.x), ys = edge.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys) - 34;
  return { beads, isles, shelves, groves, threads, roots, ropes, box: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) + 26 - y } };
}

const middle = (xs: number[]) => (Math.min(...xs) + Math.max(...xs)) / 2;
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** The land around a point, a little lower than the point: that is where its name goes. */
const blob = (p: Point, size: { x: number; y: number }, w: number) => ({ x: p.x, y: p.y + 9, rx: size.x, ry: size.y, w });

function spring(a: Point, b: Point, rest: number, k: number): void {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = ((d - rest) / d) * k;
  a.x += dx * f; a.y += dy * f;
  b.x -= dx * f; b.y -= dy * f;
}

/** Push two beads apart, along the way that takes the least moving. */
function apart(a: Point, b: Point): void {
  const ox = SPACE.x - Math.abs(b.x - a.x), oy = SPACE.y - Math.abs(b.y - a.y);
  if (ox <= 0 || oy <= 0) return;
  if (ox / SPACE.x < oy / SPACE.y) {
    const by = (ox / 2) * (b.x >= a.x ? 1 : -1);
    a.x -= by; b.x += by;
  } else {
    const by = (oy / 2) * (b.y >= a.y ? 1 : -1);
    a.y -= by; b.y += by;
  }
}
