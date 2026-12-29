// Where everything stands when a skill tree is a thing you can walk round: the levels one above the other, the skills of
// a level in a ring, each turned to where it is nearest to what it needs, and the goal on top in the middle. The order
// in a ring and what goes how thick come from the flat drawing (grow.ts), so both show the same tree.

import type { TreeSkill } from "../api";
import type { Grown } from "./grow";

export interface P3 { x: number; y: number; z: number }
export interface Spot extends P3 { id: string; row: number; /** Round the middle, 0 to the front. */ angle: number; /** Half its height. */ size: number; goal: boolean }
export interface Limb { id: string; from: string | null; to: string; path: P3[]; width: number }
export interface Grove { spots: Map<string, Spot>; limbs: Limb[]; /** The round every level stands on. */ rings: { z: number; radius: number }[]; /** Of the round it stands on. */ radius: number; ground: number; top: number }

export const LEVEL = 158;
const STONE = 62, GOAL = 172;
export const SOLID = 0.66; // how much of its height one of Plato's solids takes
const APART = 500; // from stone to stone in a ring
const PAIR = 250, LONE = 150; // how far from the middle two stand, and one that isn't the goal
const MOST = 560;
const TRIES = 72; // ways to turn a ring
const STEPS = 14; // along a limb
const RIM = 96; // of the round past the lowest ring

const turnOf = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function stand(skills: readonly TreeSkill[], flat: Grown): Grove {
  const spots = new Map<string, Spot>(), goal = skills[skills.length - 1], rows: TreeSkill[][] = [], rings: Grove["rings"] = [];
  for (const s of skills) (rows[s.level] ??= []).push(s);
  rows.forEach((row, r) => {
    row.sort((a, b) => (flat.buds.get(a.id)?.x ?? 0) - (flat.buds.get(b.id)?.x ?? 0));
    const radius = row.length === 1 ? (r === 0 || row[0] === goal ? 0 : LONE) : row.length === 2 ? PAIR : Math.min(MOST, (row.length * APART) / (2 * Math.PI));
    if (radius) rings.push({ z: r * LEVEL, radius });
    const below = row.map((s) => s.needs.map((n) => spots.get(n)).filter((p): p is Spot => p !== undefined && Math.hypot(p.x, p.y) > 1));
    let turn = 0, least = Infinity;
    for (let t = 0; t < TRIES; t++) {
      const from = (2 * Math.PI * t) / TRIES, far = below.reduce((sum, near, i) => sum + near.reduce((all, p) => all + turnOf(from + (2 * Math.PI * i) / row.length - p.angle) ** 2, 0), 0);
      if (far < least - 1e-9) [least, turn] = [far, from];
    }
    row.forEach((s, i) => {
      const angle = turnOf(turn + (2 * Math.PI * i) / row.length), top = s === goal;
      spots.set(s.id, { id: s.id, row: r, angle, x: radius * Math.sin(angle), y: radius * Math.cos(angle), z: r * LEVEL + (top ? GOAL * SOLID - STONE + 24 : 0), size: top ? GOAL : STONE, goal: top });
    });
  });
  const limbs = flat.branches.filter((b) => b.from !== null).map((b): Limb => {
    const a = spots.get(b.from!)!, c = spots.get(b.to)!, from = { ...a, z: a.z + a.size * 0.9 }, to = { ...c, z: c.z - c.size * (c.goal ? SOLID : 0.96) }, rise = to.z - from.z;
    const out = 0.12 + 0.34 * Math.max(0, c.row - a.row - 1), bow = (p: P3, k: number): P3 => ({ x: p.x * (1 + out), y: p.y * (1 + out), z: p.z + k * rise });
    return { id: b.id, from: b.from, to: b.to, width: b.width, path: curve(from, bow(from, 0.5), bow(to, -0.5), to) };
  });
  const widest = Math.max(...[...spots.values()].filter((s) => s.row === 0).map((s) => Math.hypot(s.x, s.y)));
  return { spots, limbs, rings, radius: widest + RIM, ground: -STONE, top: Math.max(...[...spots.values()].map((s) => s.z + s.size * (s.goal ? SOLID : 1))) };
}

function curve(a: P3, b: P3, c: P3, d: P3): P3[] {
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS, u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t], at = (n: "x" | "y" | "z") => k[0] * a[n] + k[1] * b[n] + k[2] * c[n] + k[3] * d[n];
    return { x: at("x"), y: at("y"), z: at("z") };
  });
}

/** From where it is looked at. */
export interface View { yaw: number; /** Above the horizon, in radians. */ tilt: number; /** Pixels per unit. */ k: number; /** What height is in the middle of the screen, and how far the middle is moved aside. */ z: number; x: number }
export interface Seen { x: number; y: number; /** Pixels per unit there. */ s: number; /** Behind the middle; negative is nearer. */ far: number }
const EYE = 2100; // how far away you stand

export function seen(p: P3, v: View, w: number, h: number): Seen {
  const right = p.x * Math.cos(v.yaw) - p.y * Math.sin(v.yaw), close = p.x * Math.sin(v.yaw) + p.y * Math.cos(v.yaw), up = p.z - v.z;
  const far = -close * Math.cos(v.tilt) - up * Math.sin(v.tilt), s = (v.k * EYE) / Math.max(EYE * 0.3, EYE + far);
  return { x: w / 2 + v.x + right * s, y: h / 2 - (up * Math.cos(v.tilt) - close * Math.sin(v.tilt)) * s, s, far };
}

const ROOM = { side: 70, above: 84, below: 58 }; // for names at the sides, and what lies under it
/** Close enough to see all of it, but not closer than `most`. */
export function fitted(g: Grove, w: number, h: number, most = 1.15): Pick<View, "k" | "z" | "x"> {
  const wide = 2 * Math.max(g.radius, ...[...g.spots.values()].map((s) => Math.hypot(s.x, s.y) + s.size)), tall = g.top - g.ground;
  const k = Math.min(most, (w - 2 * ROOM.side) / wide, (h - ROOM.above - ROOM.below) / (tall + g.radius * 0.24));
  return { k, z: (g.top + g.ground) / 2 - (ROOM.below - ROOM.above) / 2 / k - g.radius * 0.12, x: 0 };
}
