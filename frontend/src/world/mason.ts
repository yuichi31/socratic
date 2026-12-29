// Builds what is not a sculpture: terraces, round plinths, inlaid lines and small blocks, as one mesh with its colours in
// it. Places are in the room's own measure, y up. Plain numbers; room.ts draws it.

import { cross, sub, unit, type V3 } from "./gl";

/** What it is made of: stone, inlaid gold, or something that shines by itself. */
export const STONE = 0, GOLD = 1, LIGHT = 2;
export type Stuff = typeof STONE | typeof GOLD | typeof LIGHT;
export interface Built { corners: Float32Array; faces: Uint32Array; version: number }
export const PER_CORNER_BUILT = 11; // place, way it faces, colour, stuff, how much the haze takes
const TAU = 2 * Math.PI, ROUND = 72;
let versions = 0;

export class Mason {
  private readonly corners: number[] = []; private readonly faces: number[] = [];
  private get n() { return this.corners.length / PER_CORNER_BUILT; }
  private put(p: V3, way: V3, c: V3, stuff: Stuff, haze: number): number { this.corners.push(...p, ...way, ...c, stuff, haze); return this.n - 1; }

  /** A round slab: its top at `top`, its foot at `foot`, a worn edge. `inner`: where the next one stands on it, and it gets dark. */
  slab([x, z]: readonly [number, number], r: number, foot: number, top: number, on: V3, side: V3, haze = 0, inner = 0): void {
    const edge = Math.min(0.03, (top - foot) * 0.3), ring = (radius: number, y: number, way: (s: number, c: number) => V3, c: V3) => Array.from({ length: ROUND + 1 }, (_, i) => { const a = (i / ROUND) * TAU, s = Math.sin(a), k = Math.cos(a); return this.put([x + radius * s, y, z + radius * k], way(s, k), c, STONE, haze); });
    const join = (a: number[], b: number[]) => { for (let i = 0; i < ROUND; i++) this.faces.push(a[i], b[i], b[i + 1], a[i], b[i + 1], a[i + 1]); };
    const dark = (c: V3, by: number): V3 => [c[0] * by, c[1] * by, c[2] * by], out = (s: number, c: number): V3 => [s, 0, c], slant = (s: number, c: number): V3 => unit([s, 1, c]), up = (): V3 => [0, 1, 0];
    join(ring(r, foot, out, dark(side, 0.78)), ring(r, top - edge, out, side));
    join(ring(r, top - edge, slant, on), ring(r - edge, top, slant, on));
    const rim = ring(r - edge, top, up, on);
    if (inner > 0 && inner < r) { join(rim, ring(Math.min(r - edge, inner + 0.28), top, up, on)); join(ring(Math.min(r - edge, inner + 0.28), top, up, on), ring(inner * 0.98, top, up, dark(on, 0.7))); }
    else { const m = this.put([x, top, z], [0, 1, 0], on, STONE, haze); for (let i = 0; i < ROUND; i++) this.faces.push(rim[i], rim[i + 1], m); }
  }

  /** A line let into what it lies on; up a wall it stands. */
  line(path: readonly V3[], wide: number, c: V3, stuff: Stuff, haze = 0): void {
    let last: [number, number] | null = null;
    path.forEach((p, i) => {
      const along = unit(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)])), wall = Math.abs(along[1]) > 0.7, up: V3 = wall ? unit([p[0], 0, p[2]]) : [0, 1, 0], side = unit(cross(along, up)), h = wide / 2, lift = 0.008;
      const a = this.put([p[0] + side[0] * h + up[0] * lift, p[1] + side[1] * h + up[1] * lift, p[2] + side[2] * h + up[2] * lift], up, c, stuff, haze), b = this.put([p[0] - side[0] * h + up[0] * lift, p[1] - side[1] * h + up[1] * lift, p[2] - side[2] * h + up[2] * lift], up, c, stuff, haze);
      if (last) this.faces.push(last[0], last[1], a, last[1], b, a);
      last = [a, b];
    });
  }

  /** A small block with worn edges, turned by `yaw`; filled from below as far as `full`, in its own colour. */
  cube([x, y, z]: V3, half: number, yaw: number, full: number, empty: V3, filled: V3, haze = 0): void {
    const share = Math.max(0, Math.min(1, full)), cut = -half + 2 * half * share, c = Math.cos(yaw), s = Math.sin(yaw), at = (a: number, b: number, d: number): V3 => [x + a * c + d * s, y + b, z - a * s + d * c], way = (a: number, b: number, d: number): V3 => unit([a * c + d * s, b, -a * s + d * c]);
    const quad = (p: [V3, V3, V3, V3], w: V3, k: V3) => { const i = p.map((q) => this.put(q, w, k, STONE, haze)); this.faces.push(i[0], i[1], i[2], i[0], i[2], i[3]); };
    const e = half * 0.2, i = half - e;
    for (const [a, d] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const face = (u: number, b: number) => at(a * half + d * u, b, d * half - a * u);
      const band = (low: number, high: number, k: V3) => { if (high - low > 0.0005) quad([face(-i, low), face(i, low), face(i, high), face(-i, high)], way(a, 0, d), k); };
      band(-half, Math.min(cut, i), filled); band(Math.max(-half, cut), i, empty);
      const top = share >= 0.97 ? filled : empty;
      quad([face(-i, i), face(i, i), at(a * i + d * i, half, d * i - a * i), at(a * i - d * i, half, d * i + a * i)], way(a, 1, d), top);
      const from = (b: number) => face(i, b), next = (b: number) => at(d * half + a * i, b, d * i - a * half), across = way(a + d, 0, d - a); // to where the next face begins
      const corner = (low: number, high: number, k: V3) => { if (high - low > 0.0005) quad([from(low), next(low), next(high), from(high)], across, k); };
      corner(-half, Math.min(cut, i), filled); corner(Math.max(-half, cut), i, empty);
      quad([from(i), next(i), at((a + d) * i, half, (d - a) * i), at((a + d) * i, half, (d - a) * i)], way(a + d, 1, d - a), top);
    }
    const t = share >= 0.97 ? filled : empty;
    quad([at(-i, half, i), at(i, half, i), at(i, half, -i), at(-i, half, -i)], way(0, 1, 0), t);
  }

  done(): Built { return { corners: Float32Array.from(this.corners), faces: Uint32Array.from(this.faces), version: ++versions }; }
}
