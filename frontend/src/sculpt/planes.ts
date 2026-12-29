// Before stone is smooth it is a few flat planes: that is how a sculptor sets out a head. A sculpture here is smooth
// from the top down to where you know the thing, and flat planes below. The planes are triangles between corners read
// off the form itself: rows of them, every other row shifted by half.

import { ends, heightOf, SIDES, SLICES, smooth, type Radii } from "./slices";

export const ROUND = 9, HIGH = 9; // so few that you see every one, and still what it is going to be
/** For every corner how far out it is and how high: (HIGH + 1) rows of ROUND. */
export type Corners = Float32Array<ArrayBufferLike>;
export interface Planes { corners: Corners; /** The same planes as slices. */ radii: Radii }

const NARROWEST = 0.03;
const EVEN = 0.05; // how much long planes are avoided
export const angleOf = (row: number, n: number) => ((n + (row % 2) / 2) * 2 * Math.PI) / ROUND;

/** The corners of every triangle, as [row, n]: first the ones standing on a row, then the ones hanging from the next. */
export const TRIANGLES: readonly (readonly [readonly [number, number], readonly [number, number], readonly [number, number]])[] = Array.from({ length: HIGH }, (_, row) =>
  Array.from({ length: ROUND }, (_, n) => {
    const over = row % 2 ? n + 1 : n; // the corner above and between n and n + 1
    return [[[row, n], [row, n + 1], [row + 1, over]], [[row + 1, over], [row + 1, over - 1], [row, n]]] as const;
  }).flat()).flat();

const known = new WeakMap<Radii, Planes>();
export function planesOf(of: Radii): Planes {
  let made = known.get(of);
  if (!made) known.set(of, (made = setOut(of)));
  return made;
}

const LOOKS = 2; // every other slice is enough to find the rows
/** At which slices the rows lie: where the outline turns, so that a neck stays a neck. The best ones there are, by
 *  comparing the form with straight lines between them. */
export function rowsOf(of: Radii, low: number, high: number): number[] {
  const at = Array.from({ length: Math.floor((high - low) / LOOKS) + 1 }, (_, i) => low + i * LOOKS);
  if (at[at.length - 1] !== high) at.push(high);
  const outline = at.map((i) => { let sum = 0, most = 0; for (let j = 0; j < SIDES; j += 4) { const r = of[i * SIDES + j]; sum += r; most = Math.max(most, r); } return (sum * 4) / SIDES * 0.6 + most * 0.4; });
  const n = at.length, off = (a: number, b: number) => { let sum = 0; for (let k = a + 1; k < b; k++) sum += (outline[k] - outline[a] - ((outline[b] - outline[a]) * (k - a)) / (b - a)) ** 2; return sum + EVEN * ((b - a) / n) ** 2; };
  let best = Array.from({ length: n }, (_, b) => (b ? off(0, b) : 0));
  const from: number[][] = [];
  for (let row = 2; row <= HIGH; row++) {
    const next = Array<number>(n).fill(Infinity), via = Array<number>(n).fill(0);
    for (let b = row; b < n; b++) for (let a = row - 1; a < b; a++) { const sum = best[a] + off(a, b); if (sum < next[b]) { next[b] = sum; via[b] = a; } }
    best = next;
    from.push(via);
  }
  const rows = [n - 1];
  for (let row = from.length - 1; row >= 0; row--) rows.unshift(from[row][rows[0]]);
  return [at[0], ...rows.map((k) => at[k])];
}

function setOut(of: Radii): Planes {
  const [low, high] = ends(of), rows = rowsOf(of, low, high), corners = new Float32Array((HIGH + 1) * ROUND * 2);
  for (let row = 0; row <= HIGH; row++) for (let n = 0; n < ROUND; n++) {
    const i = rows[row], side = Math.round((angleOf(row, n) / (2 * Math.PI)) * SIDES) % SIDES;
    corners.set([Math.max(NARROWEST, of[i * SIDES + side]), heightOf(i)], (row * ROUND + n) * 2);
  }
  // Every direction meets one triangle in each band: the furthest it can find.
  const radii = new Float32Array(SLICES * SIDES), at = ([row, n]: readonly [number, number]) => { const c = (row * ROUND + ((n % ROUND) + ROUND) % ROUND) * 2, a = angleOf(row, n); return [corners[c] * Math.cos(a), corners[c] * Math.sin(a), corners[c + 1]]; };
  for (const t of TRIANGLES) {
    const [p, q, s] = t.map(at), angles = t.map(([row, n]) => angleOf(row, n)), from = Math.floor((Math.min(...angles) / (2 * Math.PI)) * SIDES) - 1, to = Math.ceil((Math.max(...angles) / (2 * Math.PI)) * SIDES) + 1;
    const nx = (q[1] - p[1]) * (s[2] - p[2]) - (q[2] - p[2]) * (s[1] - p[1]), ny = (q[2] - p[2]) * (s[0] - p[0]) - (q[0] - p[0]) * (s[2] - p[2]), nz = (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]), d = nx * p[0] + ny * p[1] + nz * p[2];
    const lowest = Math.min(p[2], q[2], s[2]), highest = Math.max(p[2], q[2], s[2]);
    for (let i = low; i <= high; i++) {
      const z = heightOf(i);
      if (z < lowest - 1e-6 || z > highest + 1e-6) continue;
      for (let j = from; j <= to; j++) {
        const a = (2 * Math.PI * j) / SIDES, x = Math.cos(a), y = Math.sin(a), toward = nx * x + ny * y, r = (d - nz * z) / toward;
        if (Math.abs(toward) > 1e-9 && r > 0 && within(p, q, s, [r * x, r * y, z], nx, ny, nz)) { const k = i * SIDES + (((j % SIDES) + SIDES) % SIDES); radii[k] = Math.max(radii[k], r); }
      }
    }
  }
  return { corners, radii };
}

/** Whether a point of its plane lies in the triangle. */
function within(p: number[], q: number[], s: number[], at: number[], nx: number, ny: number, nz: number): boolean {
  for (const [a, b] of [[p, q], [q, s], [s, p]]) {
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], fx = at[0] - a[0], fy = at[1] - a[1], fz = at[2] - a[2];
    if ((ey * fz - ez * fy) * nx + (ez * fx - ex * fz) * ny + (ex * fy - ey * fx) * nz < -1e-7) return false;
  }
  return true;
}

const EDGE = 0.09; // how much of the height is being smoothed at once

/** Where the smooth part ends when this much is done (0 to 1), as a slice, and how much of each slice is smooth. */
export function finished(out: Float32Array, low: number, high: number, share: number): number {
  const tall = high - low, front = high - share * (1 + EDGE) * tall;
  for (let i = 0; i < SLICES; i++) out[i] = share >= 1 ? 1 : share <= 0 ? 0 : smooth((i - front) / (EDGE * tall));
  return share < 1 ? front : -1;
}
