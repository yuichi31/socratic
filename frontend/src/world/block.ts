// The raw block round a figure, as the pieces it comes off in. The skin of the block is laid out flat (round, and up),
// cut into cells, and every cell becomes a lump of stone that reaches from the outside of the block to the figure.
// They have an order: from where the figure shows first, outwards. Plain numbers, no drawing; room.ts draws them.

import { chance } from "../tree/grow";
import type { V3 } from "./gl";

/** How far a figure reaches from its axis, in every direction (columns, once round, from the front) and height (rows, -1 to 1). */
export interface Reach { columns: number; rows: number; at: Float32Array }
export interface Piece { middle: V3; /** Outwards. */ away: V3; size: number }
export interface Block {
  /** Per corner: where it is, the middle of its piece, which piece, how near its rim (1) and which side it is on (0 out, 1 wall, 2 in). */
  corners: Float32Array;
  faces: Uint16Array;
  /** In the order they come off. */
  pieces: Piece[];
  /** The last ones stay: the figure stands on them. */
  stay: number;
  /** When the figure shows at each place, 0 to 1, same layout as Reach: near the edge of what is free it is still rough. */
  when: Float32Array;
}
export interface Cut { seed: string; pieces: number; /** Where it shows first: round, and up. */ first: readonly [number, number]; /** Half the width of the block. */ wide: number; top: number; stay: number; rough: number; }

export const PER_CORNER = 9;
const LID = 0.55; // how much of the flat layout is the top
const RHO = 0.72; // how far out the flat layout is measured
const EDGE = 0.075; // corners along a rim lie about this far apart
const TAU = 2 * Math.PI;

type P2 = [number, number];

export function reachAt(r: Reach, angle: number, y: number): number {
  const u = ((((angle / TAU) % 1) + 1) % 1) * r.columns, v = Math.max(0, Math.min(r.rows - 1.001, ((y + 1) / 2) * r.rows - 0.5)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  const at = (c: number, row: number) => r.at[row * r.columns + (c % r.columns)];
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}

/** Where the figure ends. */
export function topOf(r: Reach): number {
  for (let row = r.rows - 1; row > 0; row--) for (let c = 0; c < r.columns; c += 4) if (r.at[row * r.columns + c] > 0.03) return -1 + (2 * (row + 1)) / r.rows;
  return 1;
}

/** The part of a polygon that is nearer to p than to q. */
function nearer(poly: P2[], p: P2, q: P2): P2[] {
  const nx = (q[0] - p[0]) * RHO * RHO, ny = q[1] - p[1], mid = ((p[0] + q[0]) / 2) * nx + ((p[1] + q[1]) / 2) * ny, out: P2[] = [];
  const side = (c: P2) => c[0] * nx + c[1] * ny - mid;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], sa = side(a), sb = side(b);
    if (sa <= 0) out.push(a);
    if (sa <= 0 !== sb <= 0) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  });
  return out;
}

/** The same corner of two pieces is shaken the same way. */
function shaken(p: V3, much: number): V3 {
  if (!much) return p;
  const key = Math.round(p[0] * 211) * 7 + Math.round(p[1] * 211) * 131 + Math.round(p[2] * 211) * 1709;
  return [p[0] + (chance("x", key) - 0.5) * much, p[1] + (chance("y", key) - 0.5) * much, p[2] + (chance("z", key) - 0.5) * much];
}

const towards = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
interface Lump {
  /** The face that is seen: its rim, once round, and its middle. */
  rim: V3[]; heart: V3; half?: V3[];
  /** The face against the figure: worked out from the other, or given. */
  inside?: (p: V3) => V3; within?: { rim: V3[]; half: V3[]; heart: V3 };
  /** Of the whole piece. */
  middle: V3;
  /** Rows of corners between the two faces, and how uneven they are. */
  walls: number; rough?: number;
}
/** Collects pieces of stone as corners and faces for the graphics card. Every piece has two faces and walls between them. */
export class Lumps {
  private readonly corners: number[] = []; private readonly faces: number[] = []; private count = 0;
  add({ rim, heart, half = rim.map((c) => towards(heart, c, 0.55)), inside, within, middle, walls, rough = 0 }: Lump): void {
    const n = rim.length, piece = this.count++, put = (at: V3, near: number, side: number) => { this.corners.push(...at, ...middle, piece, near, side); return this.corners.length / PER_CORNER - 1; };
    const face = (h: V3, mid: V3[], all: V3[], side: number, flip: boolean) => {
      const m = put(h, 0, side), a = mid.map((c) => put(c, 0.5, side)), b = all.map((c) => put(c, 1, side));
      for (let k = 0; k < n; k++) { const l = (k + 1) % n; for (const [x, y, z] of [[m, a[k], a[l]], [a[k], b[k], b[l]], [a[k], b[l], a[l]]]) this.faces.push(...(flip ? [x, z, y] : [x, y, z])); }
    };
    const inn = within ?? { rim: rim.map(inside!), half: half.map(inside!), heart: inside!(heart) };
    face(heart, half, rim, 0, false);
    face(inn.heart, inn.half, inn.rim, 2, true);
    const rows = Array.from({ length: walls + 1 }, (_, i) => rim.map((c, k) => { const q = towards(c, inn.rim[k], i / walls); return put(i > 0 && i < walls ? shaken(q, rough) : q, 1, 1); }));
    for (let d = 0; d < walls; d++) for (let k = 0; k < n; k++) { const l = (k + 1) % n; this.faces.push(rows[d][k], rows[d + 1][k], rows[d + 1][l], rows[d][k], rows[d + 1][l], rows[d][l]); }
  }
  done(): Pick<Block, "corners" | "faces"> { return { corners: Float32Array.from(this.corners), faces: Uint16Array.from(this.faces) }; }
}

export function breakUp(reach: Reach, cut: Cut): Block {
  const { seed, wide } = cut, rnd = (n: number) => chance(seed, n), top = Math.min(cut.top, topOf(reach) + 0.05), high = top + LID;
  const sites: P2[] = [];
  const across = Math.max(5, Math.round(Math.sqrt((cut.pieces * TAU * RHO) / (high + 1)))), up = Math.max(3, Math.round(cut.pieces / across));
  for (let j = 0; j < up; j++) for (let i = 0; i < across; i++) {
    const n = j * across + i;
    sites.push([((i + 0.5 * (j % 2) + (rnd(n) - 0.5) * 0.95) / across) * TAU, -1 + ((j + 0.5 + (rnd(n + 999) - 0.5) * 0.95) / up) * (high + 1)]);
  }

  // The block: a square pillar that nobody measured, split by hand.
  const turn = (rnd(7) - 0.5) * 0.5, lean = (rnd(8) - 0.5) * 0.12;
  const outside = (angle: number, v: number): V3 => {
    const y = Math.min(v, top), lid = v > top ? (v - top) / LID : 0, a = angle + turn, square = 1 / (Math.abs(Math.sin(a)) ** 9 + Math.abs(Math.cos(a)) ** 9) ** (1 / 9);
    const taper = 1 - 0.07 * (y + 1), swell = 1 + 0.05 * Math.sin(angle * 2 + rnd(9) * 6) + 0.035 * Math.sin(y * 3.1 + angle + rnd(10) * 6);
    const r = Math.max(wide * square * taper * swell * (1 - lid), lid > 0 ? 0 : reachAt(reach, angle, y) + 0.05);
    return [r * Math.sin(angle) + lean * (y + 1) * 0.5, y + lid * 0.03 * Math.sin(angle * 3), r * Math.cos(angle)];
  };
  const inside = (angle: number, v: number): V3 => {
    const y = Math.min(v, 0.93), lid = v > top ? (v - top) / LID : 0, r = Math.max(0.02, reachAt(reach, angle, y) - 0.02) * (1 - lid);
    return [r * Math.sin(angle), y, r * Math.cos(angle)];
  };

  const [a0, y0] = cut.first, round = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
  const later = (angle: number, v: number) => Math.hypot(round(angle - a0) * 0.62, (Math.min(v, top) - y0) * (v < y0 ? 1.05 : 0.8)) + (v < -0.75 ? 2 : 0);
  const order = sites.map((s, i) => ({ i, at: later(s[0], s[1]) + rnd(i + 5000) * 0.3 })).sort((a, b) => a.at - b.at).map((o) => o.i);

  const reachOut = 4.2 * Math.sqrt((TAU * RHO * (high + 1)) / sites.length); // further away none can be a neighbour
  const lumps = new Lumps(), pieces: Piece[] = [];
  order.forEach((site) => {
    const p = sites[site];
    let poly: P2[] = [[p[0] - 1.6, -1], [p[0] + 1.6, -1], [p[0] + 1.6, high], [p[0] - 1.6, high]];
    sites.forEach((q, j) => { for (const wrap of [-TAU, 0, TAU]) if ((j !== site || wrap) && Math.hypot((q[0] + wrap - p[0]) * RHO, q[1] - p[1]) < reachOut && poly.length) poly = nearer(poly, p, [q[0] + wrap, q[1]]); });
    if (poly.length < 3) { pieces.push({ middle: [0, -1, 0], away: [0, 1, 0], size: 0 }); return; }
    const rim: P2[] = poly.flatMap((a, i) => {
      const b = poly[(i + 1) % poly.length], n = Math.max(1, Math.round(Math.hypot((b[0] - a[0]) * RHO, b[1] - a[1]) / EDGE));
      return Array.from({ length: n }, (_, k): P2 => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    });
    const heart: P2 = [rim.reduce((s, c) => s + c[0], 0) / rim.length, rim.reduce((s, c) => s + c[1], 0) / rim.length], n = rim.length;
    const between = (c: P2, t: number): P2 => [heart[0] + (c[0] - heart[0]) * t, heart[1] + (c[1] - heart[1]) * t];
    const out = outside(...heart), inn = inside(...heart), middle: V3 = [(out[0] + inn[0]) / 2, (out[1] + inn[1]) / 2, (out[2] + inn[2]) / 2];
    lumps.add({
      rim: rim.map((c) => shaken(outside(...c), cut.rough * 0.6)), heart: shaken(out, cut.rough), middle, walls: 3, rough: cut.rough * 0.7,
      half: rim.map((c) => shaken(outside(...between(c, 0.55)), cut.rough)), within: { heart: inn, half: rim.map((c) => inside(...between(c, 0.55))), rim: rim.map((c) => inside(...c)) },
    });
    const long = Math.hypot(out[0], out[2]) || 1;
    pieces.push({ middle, away: heart[1] > top ? [0, 1, 0] : [out[0] / long, 0, out[2] / long], size: Math.sqrt(rim.reduce((s, c, k) => { const b = rim[(k + 1) % n]; return s + (c[0] * b[1] - b[0] * c[1]) * RHO; }, 0) / 2) });
  });

  const place = new Map(order.map((site, piece) => [site, piece])), when = new Float32Array(reach.columns * reach.rows);
  for (let j = 0; j < reach.rows; j++) for (let i = 0; i < reach.columns; i++) {
    const a = (i / reach.columns) * TAU, y = -1 + (2 * (j + 0.5)) / reach.rows;
    let least = Infinity, which = 0;
    sites.forEach((s, k) => { const d = (round(s[0] - a) * RHO) ** 2 + (s[1] - y) ** 2; if (d < least) [least, which] = [d, k]; });
    when[j * reach.columns + i] = place.get(which)! / sites.length;
  }
  return { ...lumps.done(), pieces, stay: Math.round(cut.stay * sites.length), when };
}
