// Looking at the map. One number, `tilt`, goes from straight above (0: the flat map) to low over the ground (1), so 2D
// and 3D are the same map, and every angle between them is one too. Ground first, height last: x right, y towards the
// reader, z up.

import type { Point } from "./land";

export interface Look extends Point {
  /** Screen pixels per unit. */
  k: number;
  yaw: number;
  tilt: number;
}
export interface Seen extends Point {
  /** Screen pixels per unit there: nearer things are bigger. */
  s: number;
  /** Distance behind the middle of the map; negative is nearer. */
  far: number;
}

const LOWEST = (14 * Math.PI) / 180; // above the horizon
const IN_FRONT = (55 * Math.PI) / 180; // to either side of the middle
const NEAREST = 0.3; // of the eye's distance: nothing gets closer to it than this

/** How far above the horizon that is, in radians. */
export const elevation = (tilt: number) => Math.PI / 2 - tilt * (Math.PI / 2 - LOWEST);

export class Lens {
  private readonly cos: number;
  private readonly sin: number;
  private readonly up: number;
  private readonly down: number;

  constructor(readonly look: Look, readonly w: number, readonly h: number, readonly eye: number) {
    const e = elevation(look.tilt);
    this.cos = Math.cos(look.yaw);
    this.sin = Math.sin(look.yaw);
    this.up = Math.cos(e);
    this.down = Math.sin(e);
  }

  at(x: number, y: number, z = 0): Seen {
    const dx = x - this.look.x, dy = y - this.look.y;
    const right = dx * this.cos - dy * this.sin, close = dx * this.sin + dy * this.cos;
    const far = -close * this.up - z * this.down, s = (this.look.k * this.eye) / Math.max(this.eye * NEAREST, this.eye + far);
    return { x: this.w / 2 + right * s, y: this.h / 2 + (close * this.down - z * this.up) * s, s, far };
  }

  /** The point on the ground under a place on the screen. */
  ground(px: number, py: number): Point {
    const v = (py - this.h / 2) / this.look.k, close = (v * this.eye) / Math.max(0.05 * this.eye, this.down * this.eye + v * this.up);
    const s = (this.look.k * this.eye) / Math.max(this.eye * NEAREST, this.eye - close * this.up), right = (px - this.w / 2) / s;
    return { x: this.look.x + right * this.cos + close * this.sin, y: this.look.y - right * this.sin + close * this.cos };
  }
}

/** The look that shows all of some points, `room` pixels from the edges (top, right, bottom, left). */
export function fit(points: readonly (Point & { z?: number })[], look: Pick<Look, "yaw" | "tilt">, w: number, h: number, eye: number, room: readonly [number, number, number, number], most = 1.5): Look {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const out: Look = { ...look, k: 1, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  for (let i = 0; i < 6; i++) {
    const lens = new Lens(out, w, h, eye), seen = points.map((p) => lens.at(p.x, p.y, p.z));
    const x0 = Math.min(...seen.map((p) => p.x)), x1 = Math.max(...seen.map((p) => p.x)), y0 = Math.min(...seen.map((p) => p.y)), y1 = Math.max(...seen.map((p) => p.y));
    const to = lens.ground((x0 + x1) / 2, (y0 + y1) / 2);
    out.k = Math.min(most, out.k * Math.min((w - room[1] - room[3]) / (x1 - x0 || 1), (h - room[0] - room[2]) / (y1 - y0 || 1)));
    out.x = to.x;
    out.y = to.y;
  }
  // Uneven room moves the middle.
  const lens = new Lens(out, w, h, eye), to = lens.ground(w / 2 - (room[3] - room[1]) / 2, h / 2 - (room[0] - room[2]) / 2);
  return { ...out, x: to.x, y: to.y };
}

/** The least turn after which something lying `dx`, `dy` from the middle of its plot is in front of what stands there. */
export function round(yaw: number, dx: number, dy: number): number {
  const off = Math.atan2(Math.sin(Math.atan2(dx, dy) - yaw), Math.cos(Math.atan2(dx, dy) - yaw)); // from straight in front
  return yaw + Math.sign(off) * Math.max(0, Math.abs(off) - IN_FRONT);
}

/** Where to look so that a point of the ground comes out at a place on the screen. */
export function hold(p: Point, px: number, py: number, look: Look, w: number, h: number, eye: number): Look {
  let out = look;
  for (let i = 0; i < 4; i++) {
    const now = new Lens(out, w, h, eye).ground(px, py);
    out = { ...out, x: out.x + p.x - now.x, y: out.y + p.y - now.y };
  }
  return out;
}

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
export const settle = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
