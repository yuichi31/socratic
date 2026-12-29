// From a formula to stone: finds the skin of anything given as a distance (negative inside) and turns it into a mesh
// ("surface nets": one corner in every cell the skin runs through). With it, for the light: which way it faces, how open
// it lies and how thick it is there. Plain numbers, no drawing.

import type { Reach } from "./block";

export type Distance = (x: number, y: number, z: number) => number;
export interface Mesh {
  /** Per corner. */
  at: Float32Array; normal: Float32Array;
  /** How much of the sky it sees, and how much stone is behind it, 0 to 1. */
  open: Float32Array; thick: Float32Array;
  uv: Uint16Array | null;
  faces: Uint32Array | Uint16Array;
}

export const WIDE = 0.7; // everything fits in there, to either side of the axis
const BLOCK = 6; // cells that are skipped at once when the skin is far
const TAU = 2 * Math.PI;

/** `fine`: cells from side to side. */
export function skin(d: Distance, fine = 60): Mesh {
  const NX = fine, NY = Math.round(fine * 1.467), STEP = (2 * WIDE) / NX, LOW = -(NY * STEP) / 2;
  const W = NX + 1, H = NY + 1, value = new Float32Array(W * H * W).fill(1), id = (i: number, j: number, k: number) => (k * H + j) * W + i;
  const X = (i: number) => -WIDE + i * STEP, Y = (j: number) => LOW + j * STEP;
  for (let k = 0; k < W; k += BLOCK) for (let j = 0; j < H; j += BLOCK) for (let i = 0; i < W; i += BLOCK) {
    const mid = d(X(i + BLOCK / 2), Y(j + BLOCK / 2), X(k + BLOCK / 2));
    const far = Math.abs(mid) > STEP * BLOCK * 1.15;
    for (let c = k; c < Math.min(W, k + BLOCK); c++) for (let b = j; b < Math.min(H, j + BLOCK); b++) for (let a = i; a < Math.min(W, i + BLOCK); a++) value[id(a, b, c)] = far ? mid : d(X(a), Y(b), X(c));
  }
  const at: number[] = [], corner = new Int32Array(value.length).fill(-1), faces: number[] = [];
  for (let k = 0; k < NX; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    let x = 0, y = 0, z = 0, n = 0;
    const v = (c: number) => value[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))];
    let mask = 0;
    for (let c = 0; c < 8; c++) if (v(c) < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) continue;
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      if (a & bit) continue;
      const b = a | bit, va = v(a), vb = v(b);
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      x += (a & 1) + (bit === 1 ? t : 0); y += ((a >> 1) & 1) + (bit === 2 ? t : 0); z += (a >> 2) + (bit === 4 ? t : 0);
      n++;
    }
    corner[id(i, j, k)] = at.length / 3;
    at.push(X(i) + (x / n) * STEP, Y(j) + (y / n) * STEP, X(k) + (z / n) * STEP);
  }
  const square = (a: number, b: number, c: number, e: number, flip: boolean) => { if (a < 0 || b < 0 || c < 0 || e < 0) return; if (flip) faces.push(a, c, b, a, e, c); else faces.push(a, b, c, a, c, e); };
  for (let k = 1; k < NX; k++) for (let j = 1; j < NY; j++) for (let i = 1; i < NX; i++) {
    const here = value[id(i, j, k)] < 0;
    if (here !== value[id(i + 1, j, k)] < 0) square(corner[id(i, j - 1, k - 1)], corner[id(i, j, k - 1)], corner[id(i, j, k)], corner[id(i, j - 1, k)], !here);
    if (here !== value[id(i, j + 1, k)] < 0) square(corner[id(i - 1, j, k - 1)], corner[id(i - 1, j, k)], corner[id(i, j, k)], corner[id(i, j, k - 1)], !here);
    if (here !== value[id(i, j, k + 1)] < 0) square(corner[id(i - 1, j - 1, k)], corner[id(i, j - 1, k)], corner[id(i, j, k)], corner[id(i - 1, j, k)], !here);
  }
  const count = at.length / 3, normal = new Float32Array(at.length), open = new Float32Array(count), thick = new Float32Array(count), e = 0.004;
  for (let c = 0; c < count; c++) {
    let x = at[c * 3], y = at[c * 3 + 1], z = at[c * 3 + 2];
    const nx = d(x + e, y, z) - d(x - e, y, z), ny = d(x, y + e, z) - d(x, y - e, z), nz = d(x, y, z + e) - d(x, y, z - e), l = Math.hypot(nx, ny, nz) || 1;
    const u = nx / l, v = ny / l, w = nz / l, off = d(x, y, z);
    at[c * 3] = x -= u * off; at[c * 3 + 1] = y -= v * off; at[c * 3 + 2] = z -= w * off; // onto the skin exactly
    normal.set([u, v, w], c * 3);
    let shut = 0, sum = 0;
    for (let s = 1; s <= 5; s++) { const h = 0.05 * s; shut += Math.max(0, h - d(x + u * h, y + v * h, z + w * h)) / 1.7 ** s / 0.05; }
    for (let s = 1; s <= 10; s++) { const h = 0.045 * s; sum += Math.max(0, Math.min(1, -d(x - u * h, y - v * h, z - w * h) / 0.03)) / 10; }
    open[c] = Math.max(0, 1 - shut * 0.62);
    thick[c] = sum;
  }
  return { at: Float32Array.from(at), normal, open, thick, uv: null, faces: Uint32Array.from(faces) };
}

/** How far it reaches from its axis. */
export function reachOf(d: Distance, columns = 96, rows = 72): Reach {
  const at = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    const y = -1 + (2 * (j + 0.5)) / rows, a = (i / columns) * TAU, s = Math.sin(a), c = Math.cos(a);
    let r = WIDE;
    for (let n = 0; n < 40 && r > 0; n++) { const away = d(r * s, y, r * c); if (away < 0.004) break; r -= Math.max(0.006, away * 0.9); }
    at[j * columns + i] = Math.max(0, r);
  }
  return { columns, rows, at };
}
