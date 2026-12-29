// Where everything stands when a skill tree is a hill you can walk round: every level a terrace, its skills standing on
// it on the side you come from, the goal on the summit, and trails up the steps from each skill to what builds on it.
// The order on a terrace and how thick a trail is come from the flat drawing (grow.ts), so both show the same tree.

import type { TreeSkill } from "../api";
import type { Grown } from "./grow";

export interface P3 { x: number; y: number; z: number }
export interface Spot extends P3 { id: string; /** The terrace it stands on. */ row: number; /** Round the middle, 0 to the front. */ angle: number; /** Half its height. */ size: number; goal: boolean }
/** A piece of a trail: along a terrace, or up the wall to the next one. */
export interface Stretch { row: number; wall: boolean; path: P3[] }
export interface Limb { id: string; from: string | null; to: string; trail: Stretch[]; width: number }
export interface Terrace { radius: number; /** Of its top. */ z: number }
export interface Grove { spots: Map<string, Spot>; limbs: Limb[]; terraces: Terrace[]; radius: number; ground: number; top: number }

export const TILT = 0.44; // how far above the horizon you look from, to begin with
export const RISE = 86; // from one terrace to the next
const TREAD = 116, NARROW = 78, ALL_TREADS = 600; // how deep they are: less when there are many
const SUMMIT = 116;
const GOAL = 158;
export const SOLID = 0.66; // how much of its height one of Plato's solids takes
const FAN = 3; // how much of the way round is used, in radians: from the front all of it can be seen
const WIDEST_GAP = 1.05;
const TRIES = 60; // places for a row to stand
const GAPS = [1, 0.85, 0.72], IN_THE_WAY = 5; // against being near what it needs
const STEPS = 7; // along a stretch

/** The terraces' own order: levels nobody is on are left out, and the goal has the summit. */
function rowsOf(skills: readonly TreeSkill[], goal: TreeSkill, flat: Grown): TreeSkill[][] {
  const rows: TreeSkill[][] = [];
  for (const s of skills) if (s !== goal) (rows[s.level] ??= []).push(s);
  return rows.filter(Boolean).map((row) => row.sort((a, b) => (flat.buds.get(a.id)?.x ?? 0) - (flat.buds.get(b.id)?.x ?? 0)));
}

export function stand(skills: readonly TreeSkill[], flat: Grown): Grove {
  const goal = skills[skills.length - 1], rows = rowsOf(skills, goal, flat), tread = Math.max(NARROW, Math.min(TREAD, ALL_TREADS / Math.max(1, rows.length))), size = tread * 0.52;
  const terraces: Terrace[] = [{ radius: SUMMIT, z: rows.length * RISE }];
  for (let r = rows.length - 1; r >= 0; r--) terraces.unshift({ radius: Math.max(terraces[0].radius + tread, (rows[r].length * size * 1.9) / FAN + tread / 2), z: r * RISE });

  const spots = new Map<string, Spot>();
  rows.forEach((row, r) => {
    const widest = Math.min(WIDEST_GAP, FAN / row.length), ring = terraces[r].radius - tread / 2, near = row.map((s) => s.needs.map((n) => spots.get(n)).filter((p): p is Spot => p !== undefined));
    const put = (s: TreeSkill, angle: number): Spot => ({ id: s.id, row: r, angle, x: ring * Math.sin(angle), y: ring * Math.cos(angle), z: terraces[r].z + size * 0.96, size, goal: false });
    let best: Spot[] = [], least = Infinity;
    for (const part of row.length > 1 ? GAPS : [1]) for (let t = 0; t <= TRIES; t++) {
      const gap = widest * part, middle = (t / TRIES - 0.5) * (FAN - gap * row.length), at = row.map((s, i) => put(s, middle + (i - (row.length - 1) / 2) * gap));
      const cost = at.reduce((sum, s, i) => sum + near[i].reduce((all, p) => all + (s.angle - p.angle) ** 2, 0) + [...spots.values()].reduce((all, p) => all + IN_THE_WAY * covers(s, p), 0), 0) + middle * middle * 0.05 + (1 - part);
      if (cost < least - 1e-9) [least, best] = [cost, at];
    }
    for (const s of best) spots.set(s.id, s);
  });
  const summit = rows.length;
  spots.set(goal.id, { id: goal.id, row: summit, angle: 0, x: 0, y: 0, z: terraces[summit].z + GOAL * SOLID + 6, size: GOAL, goal: true });

  const limbs = flat.branches.filter((b) => b.from !== null).map((b): Limb => ({ id: b.id, from: b.from, to: b.to, width: b.width, trail: trailOf(spots.get(b.from!)!, spots.get(b.to)!, terraces) }));
  return { spots, limbs, terraces, radius: terraces[0].radius, ground: -RISE * 0.4, top: terraces[summit].z + 2 * GOAL * SOLID + 6 };
}

/** How much two of them and their names are in each other's way, seen from where you come, 0 to 1. */
function covers(a: Spot, b: Spot): number {
  const across = Math.abs(a.x - b.x) / (a.size * 2.1), up = Math.abs((a.z - b.z) * Math.cos(TILT) - (a.y - b.y) * Math.sin(TILT)) / (a.size * 2.5);
  return Math.max(0, 1 - across) * Math.max(0, 1 - up);
}

/** Up the steps, round the hill and inwards at once. */
function trailOf(a: Spot, b: Spot, terraces: readonly Terrace[]): Stretch[] {
  const from = Math.hypot(a.x, a.y), to = b.goal ? SUMMIT * 0.5 : Math.hypot(b.x, b.y), last = b.goal ? a.angle : b.angle, out: Stretch[] = [];
  const point = (radius: number, z: number): P3 => { const t = (from - radius) / (from - to || 1), angle = a.angle + (last - a.angle) * t; return { x: radius * Math.sin(angle), y: radius * Math.cos(angle), z }; };
  if (b.row <= a.row) return out;
  let radius = from;
  for (let row = a.row; row <= b.row; row++) {
    const edge = row === b.row ? to : terraces[row + 1].radius, { z } = terraces[row], start = radius;
    out.push({ row, wall: false, path: Array.from({ length: STEPS + 1 }, (_, i) => point(start + ((edge - start) * i) / STEPS, z)) });
    if (row < b.row) out.push({ row, wall: true, path: [point(edge, z), point(edge, terraces[row + 1].z)] });
    radius = edge;
  }
  return out;
}

/** From where it is looked at. */
export interface View { yaw: number; /** Above the horizon, in radians. */ tilt: number; /** Pixels per unit. */ k: number; /** What height is in the middle of the screen, and how far the middle is moved aside. */ z: number; x: number }
export interface Seen { x: number; y: number; /** Pixels per unit there. */ s: number; /** Behind the middle; negative is nearer. */ far: number }
const EYE = 2400; // how far away you stand

export function seen(p: P3, v: View, w: number, h: number): Seen {
  const right = p.x * Math.cos(v.yaw) - p.y * Math.sin(v.yaw), close = p.x * Math.sin(v.yaw) + p.y * Math.cos(v.yaw), up = p.z - v.z;
  const far = -close * Math.cos(v.tilt) - up * Math.sin(v.tilt), s = (v.k * EYE) / Math.max(EYE * 0.3, EYE + far);
  return { x: w / 2 + v.x + right * s, y: h / 2 - (up * Math.cos(v.tilt) - close * Math.sin(v.tilt)) * s, s, far };
}
/** How far on the other side of the hill it is, 0 to 1. */
export const behind = (p: P3, v: View) => { const r = Math.hypot(p.x, p.y); return r < 1 ? 0 : Math.max(0, Math.min(1, -(p.x * Math.sin(v.yaw) + p.y * Math.cos(v.yaw)) / r)); };

const ROOM = { side: 36, above: 76, below: 44 }; // for the goal's name, and what lies under it
/** Close enough to see all of it, but not closer than `most`. */
export function fitted(g: Grove, w: number, h: number, tilt = TILT, most = 1.15): Pick<View, "k" | "z" | "x"> {
  const view: View = { yaw: 0, tilt, k: 1, z: (g.top + g.ground) / 2, x: 0 };
  for (let i = 0; i < 8; i++) {
    const summit = seen({ x: 0, y: 0, z: g.top }, view, w, h).y, foot = seen({ x: 0, y: g.radius, z: g.ground }, view, w, h).y;
    const across = Array.from({ length: 5 }, (_, n) => seen({ x: g.radius * Math.cos(n * 0.16), y: g.radius * Math.sin(n * 0.16), z: 0 }, view, w, h).x - w / 2);
    view.z += ((h + ROOM.above - ROOM.below) / 2 - (summit + foot) / 2) / view.k / Math.cos(tilt);
    view.k = Math.min(most, view.k * Math.min((w / 2 - ROOM.side) / Math.max(...across), (h - ROOM.above - ROOM.below) / (foot - summit)));
  }
  return { k: view.k, z: view.z, x: 0 };
}
