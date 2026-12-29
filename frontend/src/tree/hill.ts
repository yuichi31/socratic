// One frame of the hill: the sun behind it, its terraces from the back to the front, the trails on them and the
// sculptures that stand there. Which moment that is, scene.ts decides; where everything stands, grove.ts.

import type { TreeSkill } from "../api";
import type { Stones } from "../sculpt/stones";
import { behind, type Grove, RISE, type Seen, seen, SOLID, type Spot, type Stretch, type View } from "./grove";

const SUN = 0.56; // of the hill's radius
const ROUND = 40; // corners of half a terrace

export interface Name { id: string; x: number; y: number; far: number; /** 0 to 1 */ here: number; /** On the other side of the hill, 0 to 1. */ behind: number }
export interface Colours { ink: string; wood: string; signal: string; page: string; wall: string; lit: string; rim: string; desk: string; partly: string; shadow: string }
export interface Moment {
  ctx: CanvasRenderingContext2D; view: View; w: number; h: number; colours: Colours; stones: Stones;
  by: ReadonlyMap<string, TreeSkill>;
  /** What the skill in hand rests on, itself included. */
  rests: ReadonlySet<string> | null;
  /** Where to go on. */
  here: string | null;
  /** How high the sun is, 0 to 1. */
  sun: number;
  /** How much of a terrace has come up, 0 to 1. */
  risen: (row: number) => number;
}
type Painting = Moment & { wall: CanvasGradient };

export const has = (s: TreeSkill | undefined) => s?.tier === "growing" || s?.tier === "solid";

/** Draws it, and tells where the names go. */
export function paintHill(moment: Moment, g: Grove): Name[] {
  const names: Name[] = [];
  sunUp(moment, g);
  terrace({ ...moment, wall: shadeHill(moment, g) }, g, 0, names);
  moment.ctx.globalAlpha = 1;
  return names;
}

/** As high as you have got. */
function sunUp(m: Moment, g: Grove): void {
  const { ctx, view, w, h } = m, rise = m.risen(0), r = g.radius * SUN;
  const sun = seen({ x: 0, y: 0, z: g.ground + (g.top - g.ground) * (0.2 + 0.65 * m.sun) }, view, w, h);
  ctx.globalAlpha = 1;
  ctx.fillStyle = m.colours.signal;
  ctx.beginPath();
  ctx.arc(sun.x, sun.y + (1 - rise) * 120, r * view.k * rise, 0, 2 * Math.PI);
  ctx.fill();
}

function heightNow(m: Moment, g: Grove, row: number): number {
  return g.terraces[row].z - (1 - m.risen(row * 0.6)) * RISE * 1.4;
}

/** The outline of a terrace: the half towards you, or the other one. */
function half(m: Moment, radius: number, z: number, front: boolean): Seen[] {
  const { view, w, h } = m, from = view.yaw + (front ? -0.5 : 0.5) * Math.PI;
  return Array.from({ length: ROUND + 1 }, (_, i) => { const a = from + (Math.PI * i) / ROUND; return seen({ x: radius * Math.sin(a), y: radius * Math.cos(a), z }, view, w, h); });
}
function along(m: Moment, points: readonly Seen[], start = true): void {
  points.forEach((p, i) => (i || !start ? m.ctx.lineTo(p.x, p.y) : m.ctx.moveTo(p.x, p.y)));
}

/** The light comes from the left: the walls get darker to the right. */
function shadeHill(m: Moment, g: Grove): CanvasGradient {
  const { ctx, view, w, colours } = m, r = g.radius * view.k * 1.1, wall = ctx.createLinearGradient(w / 2 + view.x - r, 0, w / 2 + view.x + r, 0);
  wall.addColorStop(0, colours.lit);
  wall.addColorStop(1, colours.wall);
  return wall;
}

/** A terrace and everything above it, from the back to the front. */
function terrace(m: Painting, g: Grove, row: number, names: Name[]): void {
  const { ctx, view, w, h, colours } = m, t = g.terraces[row], here = m.risen(row * 0.6);
  if (here > 0) {
    const z = heightNow(m, g, row), foot = row ? heightNow(m, g, row - 1) : g.ground, rim = half(m, t.radius, z, true);
    ctx.globalAlpha = Math.min(1, here * 2);
    ctx.fillStyle = m.wall;
    ctx.beginPath(); along(m, half(m, t.radius, foot, true)); along(m, [...rim].reverse(), false); ctx.closePath(); ctx.fill();
    ctx.fillStyle = colours.page;
    ctx.beginPath(); along(m, rim); along(m, half(m, t.radius, z, false), false); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = colours.rim; // the edge catches the light
    ctx.lineWidth = 1.25;
    ctx.beginPath(); along(m, rim); ctx.stroke();
  }
  const stones = [...g.spots.values()].filter((s) => s.row === row).map((s) => {
    const up = m.risen(row * 0.6 + 2), at = seen({ ...s, z: s.z + (1 - up) * 46 }, view, w, h), px = s.size * at.s;
    names.push({ id: s.id, x: at.x, y: s.goal ? at.y - px * SOLID - 10 : at.y + px * 1.02, far: at.far, here: up, behind: behind(s, view) });
    return { s, at, px, up, front: s.goal || behind(s, view) === 0 };
  }).sort((a, b) => b.at.far - a.at.far);
  const put = (front: boolean) => {
    trails(m, g, row, front);
    for (const x of stones) if (x.front === front && x.up > 0) { shade(m, x.s, x.up); stone(m, x.s, x.at, x.px, x.up); }
  };
  put(false);
  if (row + 1 < g.terraces.length) terrace(m, g, row + 1, names);
  put(true);
}

function trails(m: Moment, g: Grove, row: number, front: boolean): void {
  const { ctx, view, w, h, colours } = m;
  for (const l of g.limbs) {
    const from = m.by.get(l.from ?? ""), to = m.by.get(l.to), grown = has(from) && has(to), open = has(from) && !grown && l.to === m.here;
    const chosen = m.rests !== null, on = chosen && m.rests!.has(l.to) && m.rests!.has(l.from ?? "");
    if (chosen ? !on : !grown && !open) continue; // the ways that are still far off show when their skill is looked at
    const up = m.risen(g.spots.get(l.to)!.row * 0.6 + 1.6);
    if (up <= 0) continue;
    ctx.strokeStyle = grown && to?.fading ? colours.partly : grown ? colours.wood : colours.ink;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const part of l.trail) if (part.row === row) for (const run of towards(m, part, front)) {
      const at = run.map((p) => seen(p, view, w, h));
      ctx.globalAlpha = up;
      ctx.lineWidth = (grown ? 2 + l.width * 0.9 : 2.4) * at[0].s;
      ctx.setLineDash(grown ? [] : [0.5, 7 * at[0].s]);
      ctx.beginPath(); along(m, at); ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/** What of it lies on this side of the hill, or on the other: a wall there isn't seen at all. */
function towards(m: Moment, { path, wall }: Stretch, front: boolean): Stretch["path"][] {
  if (wall) return front && behind(path[0], m.view) === 0 ? [path] : [];
  const runs: Stretch["path"][] = [];
  let run: Stretch["path"] = [];
  for (const p of path) if ((behind(p, m.view) === 0) === front) run.push(p); else { if (run.length > 1) runs.push(run); run = []; }
  if (run.length > 1) runs.push(run);
  return runs;
}

/** The shadow at its foot. */
function shade(m: Moment, s: Spot, up: number): void {
  const { ctx, view, w, h } = m, at = seen({ ...s, z: s.z - s.size * (s.goal ? SOLID : 0.96) }, view, w, h), r = s.size * at.s * (s.goal ? 0.62 : 0.95);
  ctx.save();
  ctx.translate(at.x + r * 0.22, at.y);
  ctx.scale(1, Math.max(0.05, Math.sin(view.tilt)));
  const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  soft.addColorStop(0, m.colours.shadow);
  soft.addColorStop(1, "transparent");
  ctx.globalAlpha = up;
  ctx.fillStyle = soft;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();
}

function stone(m: Moment, s: Spot, at: Seen, px: number, up: number): void {
  const { ctx } = m;
  ctx.globalAlpha = Math.min(1, up * 1.6);
  m.stones.put(ctx, s.id, at.x, at.y, px);
}
