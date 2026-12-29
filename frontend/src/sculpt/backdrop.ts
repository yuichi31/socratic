// The flat shape behind a sculpture. Socrates has the sun, a skill tree the face of its solid, a topic one of a few by
// its name. All of them are the same number of points round a middle, so one turns into the next.

import { chance } from "../tree/grow";

const POINTS = 96; // can be split in 3, 4, 6, 8 and 12, so corners fall on a point
type Shape = (angle: number) => number; // how far out, from 0 to 1; 0 is straight up

const part = (n: number, a: number) => { const p = (2 * Math.PI) / n; return ((a + p / 2) % p + p) % p - p / 2; }; // from the nearest corner
const polygon = (n: number, size: number): Shape => (a) => (size * Math.cos(Math.PI / n)) / Math.cos(Math.PI / n - Math.abs(part(n, a)));
const SUN: Shape = () => 0.92;
const DOME: Shape = (a) => { const up = Math.cos(a), low = 0.42; return up < 0 ? Math.min(0.98, low / -up) : 0.98; };
const FLOWER: Shape = (a) => 0.8 + 0.17 * Math.abs(Math.cos(4 * a));
const BURST: Shape = (a) => 0.98 - 0.2 * (Math.abs(part(12, a)) / (Math.PI / 12));
const LEAF: Shape = (a) => { const t = Math.abs(part(4, a)) / (Math.PI / 4); return 0.7 + 0.3 * Math.pow(1 - t, 0.8); };

const OF_SOLIDS = [polygon(3, 1.12), polygon(4, 1.04), polygon(6, 1), polygon(8, 1), polygon(12, 0.98)], OF_TOPICS = [DOME, FLOWER, polygon(6, 1), BURST, LEAF, polygon(4, 1.04)];

const pick = (title: string, solid?: number): Shape => (solid !== undefined ? OF_SOLIDS[solid] : OF_TOPICS[Math.floor(chance(title.trim().toLowerCase(), 11) * OF_TOPICS.length)]);
/** The same on a canvas, `r` pixels big. */
export function trace(ctx: CanvasRenderingContext2D, title: string, solid: number | undefined, x: number, y: number, r: number): void {
  const shape = pick(title, solid);
  ctx.beginPath();
  for (let k = 0; k < POINTS; k++) { const a = (2 * Math.PI * k) / POINTS, far = shape(a) * r; if (k) ctx.lineTo(x + far * Math.sin(a), y - far * Math.cos(a)); else ctx.moveTo(x, y - far); }
  ctx.closePath();
}

const drawn = (shape: Shape) => `polygon(${Array.from({ length: POINTS }, (_, k) => {
  const a = (2 * Math.PI * k) / POINTS, r = shape(a) * 50;
  return `${(50 + r * Math.sin(a)).toFixed(2)}% ${(50 - r * Math.cos(a)).toFixed(2)}%`;
}).join(", ")})`;

export const sun = drawn(SUN);
const known = new Map<string, string>();
/** As a CSS clip-path. `solid`: which of Plato's solids stands before it. */
export function backdropOf(title: string, solid?: number): string {
  const key = `${solid ?? ""}:${title.trim().toLowerCase()}`;
  let made = known.get(key);
  if (!made) known.set(key, (made = drawn(pick(title, solid))));
  return made;
}
