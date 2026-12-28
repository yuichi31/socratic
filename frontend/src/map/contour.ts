// Coastlines: the outline of where a field of soft blobs is above a level, by marching squares, smoothed.

export interface Point { x: number; y: number }
/** A soft hill of height `w` that reaches `rx`, `ry` far. Negative: a hollow. */
export interface Blob extends Point { rx: number; ry: number; w: number }

const LEVEL = 0.25;
const SMALLEST = 900; // square units: anything less is a crumb

export function contours(blobs: readonly Blob[], cell = 12): Point[][] {
  const land = blobs.filter((b) => b.w > 0);
  if (!land.length) return [];
  const x0 = Math.min(...land.map((b) => b.x - b.rx)) - cell, y0 = Math.min(...land.map((b) => b.y - b.ry)) - cell;
  const cols = Math.ceil((Math.max(...land.map((b) => b.x + b.rx)) + cell - x0) / cell) + 1, rows = Math.ceil((Math.max(...land.map((b) => b.y + b.ry)) + cell - y0) / cell) + 1;
  const field = new Float32Array(cols * rows);
  for (const b of blobs) {
    const c0 = Math.max(0, Math.floor((b.x - b.rx - x0) / cell)), c1 = Math.min(cols - 1, Math.ceil((b.x + b.rx - x0) / cell));
    const r0 = Math.max(0, Math.floor((b.y - b.ry - y0) / cell)), r1 = Math.min(rows - 1, Math.ceil((b.y + b.ry - y0) / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const u = (x0 + c * cell - b.x) / b.rx, v = (y0 + r * cell - b.y) / b.ry, d = 1 - u * u - v * v;
      if (d > 0) field[r * cols + c] += b.w * d * d;
    }
  }
  // Each edge of the grid that the outline crosses gets a number; a square joins two of them.
  const at = (r: number, c: number) => field[r * cols + c] - LEVEL;
  const cross = (r: number, c: number, down: boolean): Point => {
    const a = at(r, c), b = down ? at(r + 1, c) : at(r, c + 1), t = a / (a - b);
    return down ? { x: x0 + c * cell, y: y0 + (r + t) * cell } : { x: x0 + (c + t) * cell, y: y0 + r * cell };
  };
  const key = (r: number, c: number, down: boolean) => (r * cols + c) * 2 + (down ? 1 : 0);
  const next = new Map<number, number>(), point = new Map<number, Point>();
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = at(r, c) > 0, b = at(r, c + 1) > 0, d = at(r + 1, c + 1) > 0, e = at(r + 1, c) > 0;
    const n = (a ? 8 : 0) | (b ? 4 : 0) | (d ? 2 : 0) | (e ? 1 : 0);
    if (n === 0 || n === 15) continue;
    const T = [r, c, false] as const, R = [r, c + 1, true] as const, B = [r + 1, c, false] as const, L = [r, c, true] as const;
    const join = (p: readonly [number, number, boolean], q: readonly [number, number, boolean]) => {
      point.set(key(...p), cross(...p));
      point.set(key(...q), cross(...q));
      next.set(key(...p), key(...q));
    };
    // The land is always on the right of the way we go.
    if (n === 8) join(T, L); else if (n === 4) join(R, T); else if (n === 2) join(B, R); else if (n === 1) join(L, B);
    else if (n === 12) join(R, L); else if (n === 6) join(B, T); else if (n === 3) join(L, R); else if (n === 9) join(T, B);
    else if (n === 14) join(B, L); else if (n === 7) join(L, T); else if (n === 11) join(T, R); else if (n === 13) join(R, B);
    else if (n === 10) { join(T, R); join(B, L); } else { join(R, B); join(L, T); }
  }
  const rings: Point[][] = [];
  while (next.size) {
    const first = next.keys().next().value!, ring: Point[] = [];
    for (let k: number | undefined = first; k !== undefined && next.has(k); ) {
      ring.push(point.get(k)!);
      const to: number = next.get(k)!;
      next.delete(k);
      k = to;
    }
    if (ring.length > 3 && area(ring) > SMALLEST) rings.push(smooth(thin(ring, cell * 1.5))); // the other way round: a lake, left out
  }
  return rings;
}

/** Positive when it goes clockwise on a screen, which is how land comes out; lakes go the other way. */
export function area(ring: readonly Point[]): number {
  let sum = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; sum += p.x * q.y - q.x * p.y; });
  return sum / 2;
}

/** Fewer points: none closer than `gap` to the one before. */
function thin(ring: Point[], gap: number): Point[] {
  const out = [ring[0]];
  for (const p of ring.slice(1)) if (Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) >= gap) out.push(p);
  return out.length > 3 ? out : ring;
}

/** Once round with Chaikin's corner cutting, after evening out the steps of the grid. */
function smooth(ring: Point[]): Point[] {
  const n = ring.length;
  const soft = ring.map((p, i) => { const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n]; return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 }; });
  return soft.flatMap((p, i) => { const q = soft[(i + 1) % n]; return [{ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 }, { x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 }]; });
}

export function inside(p: Point, ring: readonly Point[]): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
}
