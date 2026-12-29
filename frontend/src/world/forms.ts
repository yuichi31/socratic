// What is in the block: a form for every topic, worked out from its name, so the same topic always has the same one, and
// Plato's five solids for the goals of skill trees. Each is a formula for the distance to its skin; surface.ts makes a
// mesh of it. They stand between -1 and 1 and reach about 0.6 to the sides.

import { chance } from "../tree/grow";
import type { Distance } from "./surface";

const { sin, cos, abs, max, min, hypot, atan2, sqrt, PI } = Math;
const TAU = 2 * PI, clamp = (v: number, a: number, b: number) => max(a, min(b, v));
/** Two forms that grew together; the larger k, the softer the seam. */
const melt = (a: number, b: number, k: number) => { const h = max(0, k - abs(a - b)) / k; return min(a, b) - h * h * k * 0.25; };
const carve = (a: number, b: number, k: number) => -melt(-a, b, k);
/** Where both are; the larger k, the rounder the edge between them. A sharp one comes out ragged. */
const both = (a: number, b: number, k: number) => -melt(-a, -b, k);
const egg = (x: number, y: number, z: number, a: number, b: number, c: number) => { const k = hypot(x / a, y / b, z / c), g = hypot(x / (a * a), y / (b * b), z / (c * c)); return g < 1e-9 ? -min(a, b, c) : (k * (k - 1)) / g; };
const ring = (x: number, y: number, z: number, r: number, t: number) => hypot(hypot(x, y) - r, z) - t; // it stands up, facing the front
const turned = (x: number, z: number, a: number): [number, number] => [x * cos(a) - z * sin(a), x * sin(a) + z * cos(a)];

/** The same, smaller: nothing may reach out of the block. */
const shrunk = (d: Distance, by: number): Distance => (x, y, z) => d(x / by, y / by, z / by) * by;

type Family = (r: (n: number) => number) => Distance;
const FAMILIES: readonly Family[] = [
  // An egg with an opening that runs through it at a slant.
  (r) => {
    const lean = 0.25 + r(1) * 0.3, hole = 0.16 + r(2) * 0.08, high = 0.12 + r(3) * 0.18, flat = 0.4 + r(4) * 0.1;
    return (x, y, z) => { const [a, c] = turned(x, z, y * lean), body = egg(a, y - 0.02, c, 0.52, 0.93, flat), dx = a + (z * 0.35), dy = (y - high) * 0.72 + a * 0.3; return carve(body, hypot(dx, dy) - hole - 0.1 * abs(z), 0.14) * 0.8; };
  },
  // A rope tied to itself.
  (r) => {
    const thick = 0.13 + r(1) * 0.03, p = 2, q = 3, by = r(2) * TAU;
    const curve = (t: number): [number, number, number] => { const w = 0.36 + 0.19 * cos(q * t); return [w * cos(p * t + by) * 1.0, w * sin(p * t + by) * 1.42 , 0.24 * sin(q * t)]; };
    const N = 90, line = Array.from({ length: N }, (_, i) => curve((i / N) * TAU));
    return shrunk((x, y, z) => {
      let least = Infinity, at = 0;
      for (let i = 0; i < N; i++) { const c = line[i], d = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2; if (d < least) [least, at] = [d, i]; }
      let best = Infinity;
      for (const o of [at - 1, at]) { const a = line[(o + N) % N], b = line[(o + 1) % N], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], t = clamp(((x - a[0]) * ux + (y - a[1]) * uy + (z - a[2]) * uz) / (ux * ux + uy * uy + uz * uz), 0, 1); best = min(best, hypot(x - a[0] - ux * t, y - a[1] - uy * t, z - a[2] - uz * t)); }
      return best - thick;
    }, 0.94);
  },
  // A band with one side.
  (r) => {
    const wide = 0.24 + r(1) * 0.06, half = r(2) < 0.5 ? 0.5 : 1.5, start = r(3) * TAU;
    return shrunk((x, y, z) => { const a = atan2(y / 1.32, x), R = 0.42, dx = hypot(x, y / 1.32) - R, t = a * half + start, u = dx * cos(t) + z * sin(t), v = -dx * sin(t) + z * cos(t), qx = abs(u) - wide, qy = abs(v) - 0.05; return (hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - 0.035) * (half < 1 ? 0.62 : 0.3); }, 0.86);
  },
  // A pillar of the same measure again and again, turning as it climbs.
  (r) => {
    const parts = 3 + Math.floor(r(1) * 3), twist = 0.9 + r(2) * 1.1, small = 0.2 + r(3) * 0.05, big = 0.42 + r(4) * 0.08;
    return (x, y, z) => { const [a, c] = turned(x, z, y * twist), u = abs((((y + 1) / 2) * parts) % 1 - 0.5) * 2, w = big + (small - big) * u, d = (abs(a) ** 5 + abs(c) ** 5) ** 0.2; return both(d - w, abs(y) - 0.94, 0.08) * 0.58; };
  },
  // Pebbles that melted into each other.
  (r) => {
    const n = 4, parts = Array.from({ length: n }, (_, i) => { const y = -0.68 + (1.36 * i) / (n - 1), s = 0.42 - 0.07 * i + r(i + 1) * 0.07, a = r(i + 20) * TAU, off = i ? 0.13 : 0.03; return [cos(a) * off, y, sin(a) * off, s * 1.16, s * (0.78 + r(i + 30) * 0.25), s] as const; });
    return shrunk((x, y, z) => { let d = Infinity; for (const [px, py, pz, a, b, c] of parts) d = melt(d, egg(x - px, y - py, z - pz, a, b, c), 0.2); return d * 0.85; }, 0.84);
  },
  // A sponge with order in it.
  (r) => {
    const f = 6.4 + r(1) * 1.8, by = r(2) * TAU;
    return (x, y, z) => { const sheet = abs(sin(x * f + by) * cos(y * f) + sin(y * f) * cos(z * f) + sin(z * f) * cos(x * f + by)) / f - 0.058; return both(sheet * 0.75, egg(x, y, z, 0.6, 0.92, 0.6), 0.075); };
  },
  // Rings that hold each other.
  (r) => {
    const n = 3, thick = 0.095 + r(1) * 0.025, R = 0.34, by = r(2) * 0.6;
    return (x, y, z) => { let d = Infinity; for (let i = 0; i < n; i++) { const [a, c] = turned(x, z, by + (i % 2 ? PI / 2 : 0)); d = min(d, ring(a, y - (i - 1) * 0.5, c, R, thick)); } return d; };
  },
  // A flame: lobes that turn and close towards the top.
  (r) => {
    const lobes = 3 + Math.floor(r(1) * 3), twist = 1.5 + r(2) * 1.4, deep = 0.13 + r(3) * 0.08;
    return (x, y, z) => { const t = (y + 1) / 2, w = 0.6 * sqrt(max(0.0001, sin(PI * min(1, 0.16 + t * 0.86)))) * (1.02 - 0.52 * t), a = atan2(x, z) + y * twist; return max(hypot(x, z) - w * (1 - deep + deep * cos(lobes * a)), abs(y) - 0.98) * 0.55; };
  },
  // A cube that a ball was taken out of, with the ball left inside.
  (r) => {
    const s = 0.47, by = r(1) * 0.9 + 0.3, ball = 0.26 + r(2) * 0.06, gap = 0.55 + r(3) * 0.03;
    return shrunk((x, y, z) => { const [a, c] = turned(x, z, by), h = y + 0.05, q = [abs(a) - s, abs(h) - s * 1.28, abs(c) - s], cube = hypot(max(q[0], 0), max(q[1], 0), max(q[2], 0)) + min(max(q[0], q[1], q[2]), 0) - 0.03; return min(both(cube, gap - hypot(a, h * 0.86, c), 0.075), hypot(a, h, c) - ball, max(hypot(a, c) - 0.07, abs(h + 0.35) - 0.3)); }, 0.92);
  },
  // A sail: a thin shell, open to one side.
  (r) => {
    const by = r(1) * 0.7 - 0.35, open = 0.5 + r(2) * 0.25;
    return (x, y, z) => { const [a, c] = turned(x, z, by + y * 0.55), body = abs(egg(a, y, c, 0.54, 0.95, 0.5)) - 0.045, slit = c - 0.12 - open * 0.3 * abs(a) - 0.1 * y; return both(body, slit, 0.07) * 0.8; };
  },
];

/** A topic's own. */
export function formOf(title: string): Distance {
  const name = title.trim().toLowerCase(), family = FAMILIES[Math.floor(chance(name, 5) * FAMILIES.length)];
  return family((n) => chance(name, n * 17 + 3));
}
export const FAMILY_COUNT = FAMILIES.length;
export const family = (n: number, name = "x"): Distance => FAMILIES[n]((k) => chance(name, k * 17 + 3));

// --- Plato's solids ---

type P3 = [number, number, number];
const GOLD = (1 + sqrt(5)) / 2;
const unit = (p: P3): P3 => { const l = hypot(...p); return [p[0] / l, p[1] / l, p[2] / l]; };
const signs = (points: P3[]): P3[] => {
  const all = points.flatMap(([x, y, z]) => [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c): P3 => unit([a * x, b * y, c * z])))));
  return all.filter((p, i) => all.findIndex((q) => q.every((v, k) => abs(v - p[k]) < 1e-9)) === i);
};
const TETRA = ([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as P3[]).map(unit), OCTA = signs([[1, 0, 0], [0, 1, 0], [0, 0, 1]]), CUBE = signs([[1, 1, 1]]);
const ICOSA = signs([[0, GOLD, 1], [GOLD, 1, 0], [1, 0, GOLD]]), DODECA = signs([[1, 1, 1], [0, 1 / GOLD, GOLD], [1 / GOLD, GOLD, 0], [GOLD, 0, 1 / GOLD]]);
/** In the order of the Timaeus: fire, earth, air, water, and the one for the whole sky. Which way the faces look, and the corner that points up. */
const PLATO: readonly (readonly [faces: P3[], corner: P3])[] = [[TETRA.map(([x, y, z]): P3 => [-x, -y, -z]), TETRA[0]], [OCTA, CUBE[0]], [CUBE, OCTA[0]], [DODECA, ICOSA[0]], [ICOSA, DODECA[0]]];
export const SOLIDS = PLATO.length;

export function solid(n: number, size = 0.66): Distance {
  const [faces, up] = PLATO[n], flat = hypot(up[0], up[2]) || 1e-9, cx = up[0] / flat, cz = up[2] / flat;
  const stood = faces.map(([x, y, z]): P3 => { const along = x * cx + z * cz; return [along * up[1] - y * flat, along * flat + y * up[1], -x * cz + z * cx]; });
  const deep = max(...faces.map((f) => f[0] * up[0] + f[1] * up[1] + f[2] * up[2])) * size;
  return (x, y, z) => { let d = -Infinity; for (const [a, b, c] of stood) d = max(d, a * x + b * y + c * z - deep); return d; };
}
export const solidFor = (title: string): number => Math.floor(chance(title.trim().toLowerCase(), 3) * SOLIDS);
