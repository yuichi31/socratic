// One frame of a sculpture on a plain canvas, for when the graphics card can't do it (marble.ts). The slices are laid down
// from the bottom up, seen from a little above, so each covers what it stands in front of. Walls take their tone from
// how they face the light, and from lying in a hollow.

import { heightOf, isThere, SIDES, SLICES, type Radii } from "./slices";

const TONES = 28;
type Rgb = [number, number, number];
export interface Stone { tones: string[]; top: string; signal: string; shadow: string; /** The same for the graphics card, 0 to 1. */ rgb: { light: Rgb; dark: Rgb; signal: Rgb }; /** How much its veins show. */ grain: number; /** Obsidian, not marble. */ glass: boolean }

/** Black glass from its brightest side to its darkest: a hard shine, then nothing, and amber where light comes through its edge. */
const GLASS: readonly (readonly [number, string])[] = [[0, "oklch(0.8 0.02 85)"], [0.16, "oklch(0.44 0.02 75)"], [0.34, "oklch(0.21 0.014 65)"], [0.78, "oklch(0.145 0.012 60)"], [1, "oklch(0.36 0.075 68)"]];
function glassAt(t: number): string {
  const i = Math.max(1, GLASS.findIndex(([at]) => at >= t)), [a, from] = GLASS[i - 1], [b, to] = GLASS[i];
  return `color-mix(in oklab, ${to} ${((100 * (t - a)) / (b - a)).toFixed(1)}%, ${from})`;
}

/** The colours of the stone in this look, as the canvas needs them. `gold`: cast in the signal colour instead. */
export function stoneOf(on: HTMLElement, gold = false): Stone {
  const lit = gold ? "color-mix(in oklab, var(--signal) 80%, #fff)" : "var(--stone-light)", unlit = gold ? "color-mix(in oklab, var(--signal) 46%, #20100a)" : "var(--stone-dark)";
  const probe = document.createElement("i"), dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  probe.hidden = true;
  on.append(probe);
  const read = (css: string) => {
    probe.style.color = css;
    dot.clearRect(0, 0, 1, 1);
    dot.fillStyle = getComputedStyle(probe).color;
    dot.fillRect(0, 0, 1, 1);
    return [...dot.getImageData(0, 0, 1, 1).data];
  };
  const ask = (css: string) => { const [r, g, b, a] = read(css); return `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`; }, rgb = (css: string) => read(css).slice(0, 3).map((v) => v / 255) as Rgb;
  const glass = !gold && getComputedStyle(on).getPropertyValue("--stone-glass").trim() === "1", tone = (t: number) => (glass ? glassAt(t) : `color-mix(in oklab, ${unlit} ${(100 * t).toFixed(1)}%, ${lit})`);
  const stone = {
    tones: Array.from({ length: TONES }, (_, i) => ask(tone(i / (TONES - 1)))),
    top: ask(tone(glass ? 0.3 : 0.07)), signal: ask("var(--signal)"), shadow: ask("var(--stone-shadow)"),
    rgb: { light: rgb(lit), dark: rgb(unlit), signal: rgb("var(--signal)") }, grain: Number(getComputedStyle(on).getPropertyValue("--stone-grain")) || 0, glass,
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
  /** The slice above which it is smooth: a line in the signal colour. -1: all of it is. */
  front?: number;
  /** How much of it is Socrates: his eyes are set with the signal colour, in obsidian. */
  eyes?: number;
  /** How strongly the sun behind it catches its edges, 0 to 1. */
  sun?: number;
  /** Draw every side (1) or every second one (2), when there is little time. */
  step?: 1 | 2;
}

const LIGHT = ((v) => { const l = Math.hypot(...v); return v.map((x) => x / l); })([-0.5, -0.62, 0.6]); // from the upper left, before the stone
const HIDDEN = -0.03; // walls that look away by more than this are never seen
const SLAB = 2 / SLICES;
const HOLLOW = 7.5;

const X = new Float32Array(SIDES + 1), Y = new Float32Array(SIDES + 1), U = new Float32Array(SIDES + 1), V = new Float32Array(SIDES + 1), TONE = new Int8Array(SIDES);
const COS = Float32Array.from({ length: SIDES + 1 }, (_, j) => Math.cos((2 * Math.PI * j) / SIDES)), SIN = Float32Array.from({ length: SIDES + 1 }, (_, j) => Math.sin((2 * Math.PI * j) / SIDES));

export function paint(ctx: CanvasRenderingContext2D, r: Radii, stone: Stone, p: Pose): void {
  const ct = Math.cos(p.tilt), st = Math.sin(p.tilt), runs: number[][] = Array.from({ length: TONES }, () => []), step = p.step ?? 1, sides = SIDES / step, reach = 4 / step;
  const k = p.k, sx = p.x, turnAt = (i: number) => (p.turn ? p.turn[i] : 0), liftAt = (i: number) => (p.lift ? p.lift[i] : 0);
  const there = (i: number) => isThere(r, i), front = Math.round(p.front ?? -1);
  ctx.lineJoin = "round";
  ctx.lineWidth = 0.7;
  for (let i = 0; i < SLICES; i++) {
    const row = i * SIDES, solid = p.solid ? p.solid[i] : 1;
    if (solid <= 0.01 || !there(i)) continue;
    // A slice leans from its own outline to the outline of the one above it, so a pile of them has a smooth side.
    const topped = !there(i + 1), next = topped ? row : row + SIDES, under = topped && i > 0 ? row - SIDES : row, yaw = p.yaw + turnAt(i), cy = Math.cos(yaw), sy = Math.sin(yaw), z = heightOf(i) - SLAB / 2 + liftAt(i);
    for (let j = 0; j <= sides; j++) {
      const s = (j % sides) * step, q = r[row + s], u = topped ? Math.min(q, Math.max(0, q * 1.5 - r[under + s] * 0.5)) : r[next + s], dx = SIN[s] * cy + COS[s] * sy, dy = SIN[s] * sy - COS[s] * cy; // dy: away from you
      X[j] = q * dx; Y[j] = q * dy; U[j] = u * dx; V[j] = u * dy;
    }
    const far = there(i + 4) ? row + 4 * SIDES : next, near = i > 3 ? row - 3 * SIDES : row;
    for (let j = 0; j < sides; j++) {
      // The normal of the wall from its two diagonals.
      const ax = U[j + 1] - X[j], ay = V[j + 1] - Y[j], bx = U[j] - X[j + 1], by = V[j] - Y[j + 1];
      let nx = ay * SLAB - SLAB * by, ny = SLAB * bx - ax * SLAB, nz = ax * by - ay * bx;
      const m = Math.hypot(nx, ny, nz) || 1;
      nx /= m; ny /= m; nz /= m;
      if (nz * st - ny * ct < HIDDEN) { TONE[j] = -1; continue; }
      const s = j * step, own = r[row + s];
      const hollow = ((r[far + s] || own) + (r[near + s] || own) + r[row + ((j + reach) % sides) * step] + r[row + ((j + sides - reach) % sides) * step]) / 4 - own;
      TONE[j] = Math.round(Math.min(1, Math.max(0, 0.58 - 0.58 * (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) + hollow * HOLLOW)) * (TONES - 1));
    }
    const y0 = p.y - z * ct * k, y1 = y0 - SLAB * ct * k;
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
        for (let j = b; j >= a; j--) { const s = j % sides; ctx.lineTo(sx + U[s] * k, y1 - V[s] * st * k); }
        ctx.closePath();
      }
      ctx.fillStyle = i === front ? stone.signal : stone.tones[t];
      ctx.fill();
      ctx.strokeStyle = ctx.fillStyle; // hides the hairline between neighbours
      ctx.stroke();
    }
    // The top only shows where nothing stands on it, or what does is on its way.
    if (!topped && Math.abs(turnAt(i + 1) - turnAt(i)) < 1e-3 && Math.abs(liftAt(i + 1) - liftAt(i)) < 1e-3 && (!p.solid || p.solid[i + 1] > 0.99)) continue;
    ctx.beginPath();
    for (let j = 0; j < sides; j++) if (j) ctx.lineTo(sx + U[j] * k, y1 - V[j] * st * k); else ctx.moveTo(sx + U[j] * k, y1 - V[j] * st * k);
    ctx.closePath();
    ctx.fillStyle = i === front ? stone.signal : stone.top;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
