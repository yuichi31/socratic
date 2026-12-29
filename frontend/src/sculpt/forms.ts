// What a sculpture is: a stack of slices, and for each slice how far the stone reaches from a standing axis in every
// direction. Because every form is the same numbers, any form can turn into any other, and a rough block into a form.
//
// Socrates is modelled in scripts/sculpt_socrates.py. Here are the others: Plato's solids, one for each chapter, and a
// form for every topic, made from its name, so the same topic always has the same one.

import { chance } from "../tree/grow";
import { MOST, SOCRATES } from "./socrates";

export const SLICES = 160, SIDES = 192;
export type Radii = Float32Array<ArrayBufferLike>; // SLICES × SIDES, from the bottom up; side 0 looks out, and they go round to the right

/** How high a slice lies, from -1 to 1. */
export const heightOf = (slice: number) => -1 + (2 * (slice + 0.5)) / SLICES;
const WIDEST = 0.66; // nothing reaches further than this, so all of them fit the same frame

/** A form from a rule: how far it reaches at a height, in a direction. */
export function form(reach: (z: number, angle: number) => number): Radii {
  const out = new Float32Array(SLICES * SIDES);
  for (let i = 0; i < SLICES; i++) for (let j = 0; j < SIDES; j++) out[i * SIDES + j] = Math.max(0, reach(heightOf(i), (2 * Math.PI * j) / SIDES));
  return out;
}

let bust: Radii | null = null;
export function socrates(): Radii {
  if (!bust) {
    const bytes = Uint8Array.from(atob(SOCRATES), (c) => c.charCodeAt(0));
    bust = Float32Array.from({ length: SLICES * SIDES }, (_, n) => {
      const at = (n >> 1) * 3, value = n % 2 ? ((bytes[at + 1] & 15) << 8) | bytes[at + 2] : (bytes[at] << 4) | (bytes[at + 1] >> 4);
      return (value / 4095) * MOST;
    });
  }
  return bust;
}

// --- Plato's solids, standing on a corner ---

type P3 = [number, number, number];
const GOLD = (1 + Math.sqrt(5)) / 2;
const signs = (points: P3[]): P3[] => {
  const all = points.flatMap(([x, y, z]) => [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c): P3 => [a * x, b * y, c * z]))));
  return all.filter((p, i) => all.findIndex((q) => q.every((v, k) => Math.abs(v - p[k]) < 1e-9)) === i).map(unit);
};
const unit = (p: P3): P3 => { const l = Math.hypot(...p); return [p[0] / l, p[1] / l, p[2] / l]; };
const TETRA: P3[] = ([[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as P3[]).map(unit);
const OCTA = signs([[1, 0, 0], [0, 1, 0], [0, 0, 1]]), CUBE = signs([[1, 1, 1]]);
const ICOSA = signs([[0, GOLD, 1], [GOLD, 1, 0], [1, 0, GOLD]]); // turned so that its corners look where the faces of the next one do
const DODECA = signs([[1, 1, 1], [0, 1 / GOLD, GOLD], [1 / GOLD, GOLD, 0], [GOLD, 0, 1 / GOLD]]);
/** In the order of the Timaeus: fire, earth, air, water, and the one for the whole sky. Corners, and which way the faces look. */
const SOLIDS: readonly [name: string, corners: P3[], faces: P3[]][] = [
  ["Tetrahedron", TETRA, TETRA.map(([x, y, z]): P3 => [-x, -y, -z])], ["Cube", CUBE, OCTA], ["Octahedron", OCTA, CUBE], ["Icosahedron", ICOSA, DODECA], ["Dodecahedron", DODECA, ICOSA],
];

/** Turns p the way that brings `up` to the top. */
function stood(p: P3, up: P3): P3 {
  const [ux, uy, uz] = up, flat = Math.hypot(ux, uy) || 1, cx = ux / flat, cy = uy / flat;
  const along = p[0] * cx + p[1] * cy;
  return [along * uz - p[2] * flat, -p[0] * cy + p[1] * cx, along * flat + p[2] * uz];
}

function cut(n: number, size = WIDEST): Radii {
  const [, corners, faces] = SOLIDS[n], up = corners[0];
  const standing = faces.map((f) => stood(f, up)), deep = Math.max(...corners.map((c) => c.reduce((sum, v, k) => sum + v * faces[0][k], 0)));
  const tops = corners.map((c) => stood(c, up)[2]), middle = (Math.max(...tops) + Math.min(...tops)) / 2;
  return form((z, angle) => {
    const h = z / size + middle, x = Math.cos(angle), y = Math.sin(angle);
    let reach = Infinity;
    for (const [nx, ny, nz] of standing) {
      const room = deep - nz * h, toward = nx * x + ny * y;
      if (room <= 0) return 0;
      if (toward > 1e-6) reach = Math.min(reach, room / toward);
    }
    return Math.min(WIDEST, reach * size);
  });
}

// --- A form of its own for every topic ---

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
const EASED = 22; // how sharp a corner is: a dead sharp one would fall between two of the sides and show teeth
/** A shape with `n` straight sides, as a share of the circle round it. */
const straight = (n: number, a: number) => {
  const part = (2 * Math.PI) / n, at = (((a % part) + part) % part) - part / 2, side = Math.cos(at), next = Math.max(0, Math.cos(part - Math.abs(at)));
  return Math.cos(part / 2) / Math.pow(Math.pow(side, EASED) + Math.pow(next, EASED), 1 / EASED);
};
/** A curve through points spread evenly from bottom to top. */
function curve(points: readonly number[], z: number): number {
  const at = ((z + 1) / 2) * (points.length - 1), i = Math.min(points.length - 2, Math.max(0, Math.floor(at))), t = at - i;
  const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

type Maker = (pick: (n: number) => number) => (z: number, a: number) => number;
const MAKERS: readonly Maker[] = [
  // A post with a few sides that turns as it rises.
  (pick) => {
    const n = 3 + Math.floor(pick(1) * 3), turn = mix(0.9, 2, pick(2)) * (pick(3) < 0.5 ? -1 : 1), waist = mix(0.2, 0.34, pick(4)), low = pick(5) * 0.5;
    return (z, a) => (waist + (0.56 - waist) * Math.pow(Math.abs(z + 0.2 - low), 1.7)) * mix(1, straight(n, a + turn * z), 0.92);
  },
  // Beads on a string, square ones: a column that could go on.
  (pick) => {
    const beads = 3 + Math.floor(pick(1) * 2), wide = mix(0.36, 0.46, pick(2)), slim = wide * mix(0.42, 0.56, pick(3)), turn = pick(4) < 0.5 ? 0 : Math.PI / 4 / beads;
    return (z, a) => { const at = ((z + 1) / 2) * beads, part = at - Math.floor(at); return mix(slim, wide, 1 - Math.abs(part * 2 - 1)) * straight(4, a + turn * Math.floor(at) * 2 + Math.PI / 4) * 1.18; };
  },
  // A jar, with flutes round its belly.
  (pick) => {
    const belly = mix(0.46, 0.58, pick(1)), neck = mix(0.13, 0.2, pick(2)), flutes = 14 + 2 * Math.floor(pick(3) * 5), high = pick(4) < 0.5;
    const side = high ? [0.2, 0.15, 0.3, belly * 0.86, belly, belly * 0.72, neck, neck * 1.02, neck * 1.75] : [0.24, 0.3, belly * 0.94, belly, belly * 0.8, neck * 1.5, neck, neck * 1.05, neck * 1.7];
    return (z, a) => { const r = curve(side, z); return r * (1 - 0.055 * smooth((r - 0.3) / 0.12) * Math.pow(Math.abs(Math.cos((flutes / 2) * a)), 3)); };
  },
  // A ribbon wound round nothing.
  (pick) => {
    const turn = mix(1.5, 2.5, pick(1)) * (pick(2) < 0.5 ? -1 : 1), wide = mix(0.46, 0.58, pick(3)), thin = mix(0.13, 0.19, pick(4));
    return (z, a) => { const w = wide * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(z), 4))) * mix(0.72, 1, smooth((1 - z) / 1.6)), t = thin * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(z), 6))), b = a + turn * z; return w && t ? (w * t) / Math.hypot(t * Math.cos(b), w * Math.sin(b)) : 0; };
  },
  // Stones, one on the other.
  (pick) => {
    const n = 4 + Math.floor(pick(1) * 2), sizes = Array.from({ length: n }, (_, k) => mix(1, 0.42, k / (n - 1)) * mix(0.82, 1.15, pick(10 + k))), all = sizes.reduce((a, b) => a + b, 0);
    let from = -1;
    const stones = sizes.map((s, k) => { const h = (2 * s) / all, stone = { z: from + h / 2, h: h / 2, r: Math.min(0.6, s * mix(0.5, 0.6, pick(20 + k))), flat: mix(0.72, 0.95, pick(30 + k)), at: pick(40 + k) * 3.1, off: mix(0, 0.06, pick(50 + k)) }; from += h; return stone; });
    return (z, a) => { const s = stones.find((x) => z <= x.z + x.h) ?? stones[n - 1], u = (z - s.z) / s.h, b = a - s.at; return s.r * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 1 / 2.6) * mix(s.flat, 1, Math.pow(Math.cos(b), 2)) + s.off * Math.cos(b * 1) * 0.5; };
  },
  // A shell: ribs that lean, gathered at the tip.
  (pick) => {
    const ribs = 5 + Math.floor(pick(1) * 4), lean = mix(1, 2.1, pick(2)) * (pick(3) < 0.5 ? -1 : 1), side = [0.1, 0.36, mix(0.5, 0.58, pick(4)), 0.5, 0.36, 0.2, 0.03];
    return (z, a) => curve(side, z) * (0.8 + 0.2 * Math.pow(Math.abs(Math.cos((ribs * (a + lean * z)) / 2)), 0.7));
  },
];

const known = new Map<string, Radii>();
const once = (key: string, make: () => Radii) => { let made = known.get(key); if (!made) known.set(key, (made = make())); return made; };
const nameOf = (title: string) => title.trim().toLowerCase();

/** A topic's own form. */
export const formOf = (title: string): Radii => once(nameOf(title), () => form(MAKERS[Math.floor(chance(nameOf(title), 7) * MAKERS.length)]((n) => chance(nameOf(title), 100 + n))));

/** One of Plato's solids by number, or the one that belongs to a goal. */
export const solid = (n: number): Radii => once(`:${n % SOLIDS.length}`, () => cut(n % SOLIDS.length));
export const solidOf = (goal: string): Radii => solid(Math.floor(chance(nameOf(goal), 3) * SOLIDS.length));

// --- Before it is a form it is a block ---

const EDGE = 0.1; // how much of the height is being worked on at once
const CHIPPED = 0.035, CHIP_HIGH = 9, CHIP_WIDE = 8; // how deep the chisel went, and how big its marks are
const ROUND = SIDES / CHIP_WIDE;
/** Soft bumps, the same all the way round. */
function chips(y: number, x: number): number {
  const i = Math.floor(y), j = Math.floor(x), v = smooth(y - i), u = smooth(x - j), at = (a: number, b: number) => chance(`chip${a}`, b % ROUND);
  return mix(mix(at(i, j), at(i, j + 1), u), mix(at(i + 1, j), at(i + 1, j + 1), u), v);
}

/** The block a form is cut from: as big as it has to be, with the marks of the chisel. */
export function blockOf(of: Radii): Radii {
  let wide = 0, low = SLICES, high = 0;
  for (let i = 0; i < SLICES; i++) for (let j = 0; j < SIDES; j++) {
    const r = of[i * SIDES + j], a = (2 * Math.PI * j) / SIDES;
    if (r > 0.02) { low = Math.min(low, i); high = Math.max(high, i); }
    wide = Math.max(wide, Math.abs(r * Math.sin(a)), Math.abs(r * Math.cos(a)));
  }
  const out = new Float32Array(SLICES * SIDES);
  for (let i = low; i <= high; i++) for (let j = 0; j < SIDES; j++) {
    const a = (2 * Math.PI * j) / SIDES, r = (wide * Math.SQRT2) * straight(4, a + Math.PI / 4), edge = Math.min(1, Math.min(i - low, high - i) / 4);
    out[i * SIDES + j] = r * (0.965 + 0.03 * edge + CHIPPED * (chips(i / CHIP_HIGH, j / CHIP_WIDE) - 0.5));
  }
  return out;
}

/** The form cut out of its block from the top down, as far as `share` (0 to 1). Returns the slice being worked on, or -1. */
export function carve(out: Radii, of: Radii, block: Radii, share: number): number {
  let low = SLICES, high = 0;
  for (let i = 0; i < SLICES; i++) if (block[i * SIDES] > 0) { low = Math.min(low, i); high = Math.max(high, i); }
  const front = high - share * (1 + EDGE) * (high - low), reach = EDGE * (high - low);
  for (let i = 0; i < SLICES; i++) {
    const free = share >= 1 ? 1 : share <= 0 ? 0 : smooth((i - front) / reach);
    for (let j = i * SIDES; j < (i + 1) * SIDES; j++) out[j] = block[j] + (of[j] - block[j]) * free;
  }
  return share > 0 && share < 1 ? Math.min(high, Math.max(low, Math.round(front))) : -1;
}
