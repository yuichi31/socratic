// What a sculpture is made of: a stack of slices, and for each slice how far the stone reaches from a standing axis in
// every direction. Because every form is the same numbers, any form can turn into any other (figure.ts).

export const SLICES = 160, SIDES = 192;
export type Radii = Float32Array<ArrayBufferLike>; // SLICES × SIDES, from the bottom up; side 0 looks out, and they go round to the right

/** How high a slice lies, from -1 to 1. */
export const heightOf = (slice: number) => -1 + (2 * (slice + 0.5)) / SLICES;

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

/** A form from a rule: how far it reaches at a height, in a direction. */
export function form(reach: (z: number, angle: number) => number): Radii {
  const out = new Float32Array(SLICES * SIDES);
  for (let i = 0; i < SLICES; i++) for (let j = 0; j < SIDES; j++) out[i * SIDES + j] = Math.max(0, reach(heightOf(i), (2 * Math.PI * j) / SIDES));
  return out;
}

/** Whether there is any stone at this height. */
export const isThere = (r: Radii, slice: number) => slice >= 0 && slice < SLICES && r[slice * SIDES] + r[slice * SIDES + SIDES / 4] + r[slice * SIDES + SIDES / 2] > 0.004;

/** Its lowest and its highest slice. */
export function ends(r: Radii): [low: number, high: number] {
  let low = 0, high = SLICES - 1;
  while (low < high && !isThere(r, low)) low++;
  while (high > low && !isThere(r, high)) high--;
  return [low, high];
}
