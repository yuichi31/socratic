// What is in the air: chips and dust from a blow, and a few specks that float in the light. No drawing.

import type { V3 } from "./gl";

const FLOATING = 46, MOST = 420, PER_PIECE = 26;
interface Speck { at: [number, number, number]; v: [number, number, number]; age: number; life: number; size: number; chip: boolean }

export class Dust {
  /** Six numbers for each: where, how big, how clear, and whether it is a chip. */
  readonly data = new Float32Array(MOST * 6);
  private specks: Speck[] = [];

  /** A blow at these places. */
  puff(places: readonly V3[], size: number): void {
    const r = () => Math.random() - 0.5;
    for (const p of places) for (let i = 0; i < PER_PIECE && this.specks.length < MOST - FLOATING; i++) {
      const chip = i % 3 === 0;
      this.specks.push({ at: [p[0] + r() * 0.2 * size, p[1] + r() * 0.2 * size, p[2] + 0.3 * size], v: [r() * 1.6 * size, (0.3 + Math.random()) * 0.9 * size, (0.4 + Math.random()) * size], age: 0, life: chip ? 1.1 + Math.random() * 0.6 : 1.2 + Math.random() * 1.6, size: size * (chip ? 0.02 + Math.random() * 0.03 : 0.12 + Math.random() * 0.22), chip });
    }
  }
  clear(): void { this.specks = []; }

  step(dt: number): boolean {
    for (const p of this.specks) {
      p.age += dt;
      p.v[1] -= (p.chip ? 4.2 : 0.25) * dt;
      const drag = Math.exp(-dt * (p.chip ? 0.4 : 1.9));
      for (let k = 0; k < 3; k++) { p.v[k] *= k === 1 && p.chip ? 1 : drag; p.at[k] += p.v[k] * dt; }
      if (p.at[1] < 0.01) { p.at[1] = 0.01; p.v = [p.v[0] * 0.3, -p.v[1] * 0.25, p.v[2] * 0.3]; }
    }
    this.specks = this.specks.filter((p) => p.age < p.life);
    return this.specks.length > 0;
  }

  /** Writes them down for the card and says how many there are. `floats`: with what is always in the air, before `eye`. */
  fill(time: number, eye: V3, floats: boolean): number {
    let n = 0;
    const put = (at: readonly number[], size: number, clear: number, chip: number) => { if (n < MOST) this.data.set([...at, size, clear, chip], n++ * 6); };
    for (const p of this.specks) { const t = p.age / p.life; put(p.at, p.size * (p.chip ? 1 : 1 + t * 2.2) * 2.4, p.chip ? Math.min(1, (1 - t) * 4) : 0.22 * (1 - t) * Math.min(1, t * 10), p.chip ? 1 : 0); }
    if (floats) for (let i = 0; i < FLOATING; i++) {
      const r = (k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
      put([eye[0] + (r(1) - 0.5) * 9 + Math.sin(time * 0.12 + i) * 0.5, 0.2 + ((r(2) * 4 + time * 0.03 * (0.4 + r(3))) % 4), eye[2] - 5 - r(4) * 7], 0.02 + r(5) * 0.025, 0.3 + 0.3 * Math.sin(time * 0.6 + i * 2.1), 0);
    }
    return n;
  }
}
