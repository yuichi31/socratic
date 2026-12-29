// One frame of a sculpture on a canvas. The slices are laid down from the bottom up, seen from a little above, so each
// covers what it stands in front of. Walls take their tone from how they face the light, and from lying in a hollow.

import { heightOf, SIDES, SLICES, type Radii } from "./forms";

const TONES = 20;
export interface Stone { tones: string[]; top: string; signal: string; shadow: string }

/** The colours of the stone in this look, as the canvas needs them. */
export function stoneOf(on: HTMLElement): Stone {
  const probe = document.createElement("i"), dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  probe.hidden = true;
  on.append(probe);
  const ask = (css: string) => {
    probe.style.color = css;
    dot.clearRect(0, 0, 1, 1);
    dot.fillStyle = getComputedStyle(probe).color;
    dot.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = dot.getImageData(0, 0, 1, 1).data;
    return `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
  };
  const stone = {
    tones: Array.from({ length: TONES }, (_, i) => ask(`color-mix(in oklab, var(--stone-dark) ${((100 * i) / (TONES - 1)).toFixed(1)}%, var(--stone-light))`)),
    top: ask("color-mix(in oklab, var(--stone-dark) 7%, var(--stone-light))"), signal: ask("var(--signal)"), shadow: ask("var(--stone-shadow)"),
  };
  probe.remove();
  return stone;
}

export interface Pose {
  /** Which way it looks: 0 straight at you, more is to the right. */
  yaw: number;
  /** From how high it is seen, in radians. */
  tilt: number;
  /** Where its middle is and how many pixels half its height takes. */
  x: number; y: number; k: number;
  /** Per slice: turned by this much more, out of place by this much of its height, and how solid it is (0 to 1). */
  turn?: ArrayLike<number>; lift?: ArrayLike<number>; solid?: ArrayLike<number>;
  /** The slice that is being worked on, in the signal colour. */
  at?: number;
  /** Draw every side (1) or every second one (2), when there is little time. */
  step?: 1 | 2;
}

const LIGHT = ((v) => { const l = Math.hypot(...v); return v.map((x) => x / l); })([-0.5, -0.62, 0.6]); // from the upper left, before the stone
const SEEN = 0.1; // walls that look away by more than this are never seen
const SLAB = 2 / SLICES;
const HOLLOW = 7.5;

const X = new Float32Array(SIDES + 1), Y = new Float32Array(SIDES + 1), TONE = new Int8Array(SIDES);
const COS = Float32Array.from({ length: SIDES + 1 }, (_, j) => Math.cos((2 * Math.PI * j) / SIDES)), SIN = Float32Array.from({ length: SIDES + 1 }, (_, j) => Math.sin((2 * Math.PI * j) / SIDES));

export function paint(ctx: CanvasRenderingContext2D, r: Radii, stone: Stone, p: Pose): void {
  const ct = Math.cos(p.tilt), st = Math.sin(p.tilt), runs: number[][] = Array.from({ length: TONES }, () => []), step = p.step ?? 1, sides = SIDES / step, reach = 4 / step;
  ctx.lineJoin = "round";
  for (let i = 0; i < SLICES; i++) {
    const row = i * SIDES, solid = p.solid ? p.solid[i] : 1;
    if (solid <= 0.01 || r[row] + r[row + SIDES / 4] + r[row + SIDES / 2] <= 0.004) continue;
    const yaw = p.yaw + (p.turn ? p.turn[i] : 0), cy = Math.cos(yaw), sy = Math.sin(yaw), z = heightOf(i) - SLAB / 2 + (p.lift ? p.lift[i] : 0);
    for (let j = 0; j <= sides; j++) {
      const s = (j % sides) * step, q = r[row + s];
      X[j] = q * (SIN[s] * cy + COS[s] * sy);
      Y[j] = -q * (COS[s] * cy - SIN[s] * sy); // away from you
    }
    const above = i + 1 < SLICES && r[row + SIDES] > 0 ? row + SIDES : row, below = i > 0 && r[row - SIDES] > 0 ? row - SIDES : row, rise = SLAB * ((above - below) / SIDES || 1);
    const far = i + 3 < SLICES ? row + 3 * SIDES : row, near = i > 2 ? row - 3 * SIDES : row;
    for (let j = 0; j < sides; j++) {
      let nx = Y[j + 1] - Y[j], ny = X[j] - X[j + 1];
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      if (nx * X[j] + ny * Y[j] < 0) { nx = -nx; ny = -ny; }
      if (ny > SEEN) { TONE[j] = -1; continue; }
      const s = j * step, own = r[row + s], nz = -(r[above + s] - r[below + s]) / rise, m = Math.hypot(1, nz);
      const hollow = ((r[far + s] || own) + (r[near + s] || own) + r[row + ((j + reach) % sides) * step] + r[row + ((j + sides - reach) % sides) * step]) / 4 - own;
      const lit = (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / m;
      TONE[j] = Math.round(Math.min(1, Math.max(0, 0.58 - 0.58 * lit + hollow * HOLLOW)) * (TONES - 1));
    }
    const y0 = p.y - z * ct * p.k, y1 = y0 - SLAB * ct * p.k, k = p.k, sx = p.x;
    if (p.solid) ctx.globalAlpha = solid;
    // Walls next to each other with the same tone are one piece.
    for (const list of runs) list.length = 0;
    let from = 0;
    while (from < sides && TONE[from] === TONE[(from + sides - 1) % sides]) from++;
    for (let n = 0, start = from % sides; n < sides; ) {
      let long = 1;
      while (n + long < sides && TONE[(start + long) % sides] === TONE[start]) long++;
      if (TONE[start] >= 0) runs[TONE[start]].push(start, long);
      n += long;
      start = (start + long) % sides;
    }
    for (let t = 0; t < TONES; t++) {
      const list = runs[t];
      if (!list.length) continue;
      ctx.beginPath();
      for (let n = 0; n < list.length; n += 2) {
        const a = list[n], b = a + list[n + 1];
        for (let j = a; j <= b; j++) { const s = j % sides; if (j === a) ctx.moveTo(sx + X[s] * k, y0 - Y[s] * st * k); else ctx.lineTo(sx + X[s] * k, y0 - Y[s] * st * k); }
        for (let j = b; j >= a; j--) { const s = j % sides; ctx.lineTo(sx + X[s] * k, y1 - Y[s] * st * k); }
        ctx.closePath();
      }
      ctx.fillStyle = i === p.at ? stone.signal : stone.tones[t];
      ctx.fill();
      ctx.strokeStyle = ctx.fillStyle; // hides the hairline between neighbours
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.beginPath();
    for (let j = 0; j < sides; j++) if (j) ctx.lineTo(sx + X[j] * k, y1 - Y[j] * st * k); else ctx.moveTo(sx + X[j] * k, y1 - Y[j] * st * k);
    ctx.closePath();
    ctx.fillStyle = i === p.at ? stone.signal : stone.top;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
