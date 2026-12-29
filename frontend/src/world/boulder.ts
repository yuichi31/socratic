// The raw stone round the sculpture of a topic: a rock with flat faces that fits round it, and every face comes off in one
// piece, or in a few when it is large. The rock is what is left where a few dozen planes cut, each as near to the sculpture
// as it can be. Plain numbers.

import { chance } from "../tree/grow";
import { type Block, Lumps, type Piece, type Reach, reachAt, topOf } from "./block";
import { dot, sub, unit, type V3 } from "./gl";

const NEAR = 0.045, MORE = 0.1; // how far a face is from what is in it: at least, and at most that much more
const STAY = 0.12; // this share stays: it stands on them
const LOW = -1, WIDE = 3;
const LARGE = 0.13; // a face with more surface is split
const EDGE = 0.16; // corners along an edge lie about this far apart
const TURN = Math.PI * (3 - Math.sqrt(5));

interface Plane { n: V3; off: number }

/** The part of a flat polygon that lies behind a plane. */
function behind(poly: V3[], { n, off }: Plane): V3[] {
  const out: V3[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], da = dot(n, a) - off, db = dot(n, b) - off;
    if (da <= 0) out.push(a);
    if (da <= 0 !== db <= 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  });
  return out;
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const middleOf = (poly: readonly V3[]): V3 => [0, 1, 2].map((k) => poly.reduce((s, p) => s + p[k], 0) / poly.length) as unknown as V3;

const areaOf = (poly: readonly V3[], n: V3): number => { const m = poly[0]; return Math.abs(poly.reduce((s, c, k) => s + dot(n, cross(sub(c, m), sub(poly[(k + 1) % poly.length], m))), 0)) / 2; };
/** A large face breaks across, more than once if need be. */
function split(poly: V3[], n: V3, r: (k: number) => number, at = 1): V3[][] {
  if (poly.length < 3 || areaOf(poly, n) < LARGE * (0.7 + r(at) * 0.8) || at > 15) return poly.length > 2 ? [poly] : [];
  let long: V3 = [0, 0, 0];
  poly.forEach((a) => poly.forEach((b) => { const d = sub(b, a); if (Math.hypot(...d) > Math.hypot(...long)) long = d; }));
  const across = unit(cross(n, long)), way = unit([0, 1, 2].map((k) => long[k] / Math.hypot(...long) + across[k] * (r(at + 40) - 0.5) * 0.9) as unknown as V3), off = dot(way, middleOf(poly)) + (r(at + 80) - 0.5) * 0.2 * Math.hypot(...long);
  return [...split(behind(poly, { n: way, off }), n, r, at * 2), ...split(behind(poly, { n: [-way[0], -way[1], -way[2]], off: -off }), n, r, at * 2 + 1)];
}

/** `skin`: corners of the sculpture, three numbers each. */
export function hew(skin: Float32Array, reach: Reach, seed: string, count: number): Block {
  const r = (n: number) => chance(seed, n), planes: Plane[] = [];
  for (let i = 0; i < count; i++) { // spread evenly over all directions but straight down, then shaken
    const y = 0.98 - (1.7 * (i + 0.5)) / count, a = i * TURN + r(1) * 6, flat = Math.sqrt(Math.max(0, 1 - y * y)), n = unit([flat * Math.sin(a) + (r(i + 100) - 0.5) * 0.34, y + (r(i + 200) - 0.5) * 0.3, flat * Math.cos(a) + (r(i + 300) - 0.5) * 0.34]);
    let off = -Infinity;
    for (let c = 0; c < skin.length; c += 9) off = Math.max(off, n[0] * skin[c] + n[1] * skin[c + 1] + n[2] * skin[c + 2]);
    planes.push({ n, off: off + NEAR + r(i + 400) ** 2 * MORE });
  }
  const floor: Plane = { n: [0, -1, 0], off: -LOW };
  const faces = planes.map((p) => {
    const u = unit(cross(Math.abs(p.n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], p.n)), v = cross(p.n, u), corner = (a: number, b: number): V3 => [0, 1, 2].map((k) => p.n[k] * p.off + u[k] * a + v[k] * b) as unknown as V3;
    let poly = [corner(-WIDE, -WIDE), corner(WIDE, -WIDE), corner(WIDE, WIDE), corner(-WIDE, WIDE)];
    for (const q of [...planes, floor]) if (q !== p && poly.length) poly = behind(poly, q);
    return { plane: p, poly };
  }).filter((f) => f.poly.length > 2).flatMap(({ plane, poly }, i) => split(poly, plane.n, (n) => r(i * 37 + n + 1000)).map((part) => ({ plane, poly: part })));

  const later = (m: V3, i: number) => -m[1] - m[2] * 0.55 - m[0] * 0.15 + r(i + 500) * 0.3; // from the top down, and where it is seen first
  const order = faces.map((f, i) => { const heart = middleOf(f.poly); return { ...f, heart, at: later(heart, i) }; }).sort((a, b) => a.at - b.at);

  const lumps = new Lumps(), pieces: Piece[] = [], top = topOf(reach) - 0.04;
  const inside = (p: V3): V3 => { const a = Math.atan2(p[0], p[2]), y = Math.min(p[1], top), k = Math.min(Math.hypot(p[0], p[2]), Math.max(0.02, reachAt(reach, a, y) - 0.02)); return [k * Math.sin(a), y, k * Math.cos(a)]; };
  for (const { poly, plane, heart } of order) {
    const rim = poly.flatMap((a, i) => { const b = poly[(i + 1) % poly.length], d = sub(b, a), n = Math.max(1, Math.round(Math.hypot(...d) / EDGE)); return Array.from({ length: n }, (_, k): V3 => [a[0] + (d[0] * k) / n, a[1] + (d[1] * k) / n, a[2] + (d[2] * k) / n]); });
    const inn = inside(heart), middle: V3 = [(heart[0] + inn[0]) / 2, (heart[1] + inn[1]) / 2, (heart[2] + inn[2]) / 2];
    lumps.add({ rim, heart, inside, middle, walls: 2 });
    pieces.push({ middle, away: plane.n, size: Math.sqrt(areaOf(poly, plane.n)) });
  }

  // What lies under a piece is what is nearest to its plane, and to its middle.
  const when = new Float32Array(reach.columns * reach.rows);
  for (let j = 0; j < reach.rows; j++) for (let i = 0; i < reach.columns; i++) {
    const a = (i / reach.columns) * 2 * Math.PI, k = reach.at[j * reach.columns + i], p: V3 = [k * Math.sin(a), -1 + (2 * (j + 0.5)) / reach.rows, k * Math.cos(a)];
    let least = Infinity, which = 0;
    order.forEach(({ plane, heart }, n) => { const d = plane.off - dot(plane.n, p) + Math.hypot(...sub(p, heart)) * 0.6; if (d < least) [least, which] = [d, n]; });
    when[j * reach.columns + i] = which / order.length;
  }
  return { ...lumps.done(), pieces, stay: Math.round(STAY * pieces.length), when };
}
