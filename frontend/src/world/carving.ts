// What has come off a block so far, and what is coming off right now: pieces glow, break away, fall, bounce, lie there and
// sink. In the figure's own measure (-1 to 1). No drawing: `data` is the picture the shader reads (three rows: moved by
// and how big, turned, glow).

import { chance } from "../tree/grow";
import type { Block } from "./block";
import type { V3 } from "./gl";

const LIES_S = 3.2, SINKS_S = 1.4, WAIT_S = 0.05; // from piece to piece
const BOUNCE = 0.24, RUB = 0.45;
export const ROWS = 3;

interface Loose { piece: number; wait: number; at: [number, number, number]; v: [number, number, number]; q: [number, number, number, number]; spin: [number, number, number]; rest: number; lies: number }

export class Carving {
  readonly data: Float32Array;
  /** Something changed: the picture has to go to the card again. */
  fresh = true;
  /** How much is free, 0 to 1, as the figure's own polish follows it. */
  freed = 0;
  private count = 0;
  private loose: Loose[] = [];
  private hint = 0; private hinted = 0;
  private flash = 0;

  constructor(readonly block: Block, private readonly floor = -1, private readonly gravity = 5) {
    const n = block.pieces.length;
    this.data = new Float32Array(n * 4 * ROWS);
    for (let i = 0; i < n; i++) { this.data[i * 4 + 3] = 1; this.data[(n + i) * 4 + 3] = 1; }
  }
  private get n() { return this.block.pieces.length; }
  private target(share: number): number { return Math.round(Math.max(0, Math.min(1, share)) * (this.n - this.block.stay)); }

  /** As it is, without any falling. */
  set(share: number): void {
    this.count = this.target(share);
    this.freed = this.count / this.n;
    this.loose = [];
    for (let i = 0; i < this.n; i++) this.data[i * 4 + 3] = i < this.count ? 0 : 1;
    this.fresh = true;
  }

  /** Frees it up to there: pieces break off one after the other. Returns where the first of them were. At least one goes when there is anything new. `tidy`: they fall close by and are soon gone. */
  strike(share: number, more = 0, tidy = false): V3[] {
    const to = Math.min(this.n - this.block.stay, Math.max(this.target(share), more ? this.count + more : 0)), from = this.count;
    if (to <= from) { if (to < from - 8) this.set(share); return []; } // a few too many that came off along the way stay off
    const every = Math.min(WAIT_S, 1.1 / (to - from));
    for (let i = from; i < to; i++) {
      const p = this.block.pieces[i], r = (k: number) => chance("fall", i * 13 + k) - 0.5, hard = (0.75 + (r(1) + 0.5) * 0.9) * (tidy ? 0.5 : 1);
      this.loose.push({ piece: i, wait: (i - from) * every, at: [0, 0, 0], v: [p.away[0] * hard + r(2) * 0.5, 0.35 + (r(3) + 0.5) * 0.9 + p.away[1], p.away[2] * hard + r(4) * 0.5], q: [0, 0, 0, 1], spin: [r(5) * 9, r(6) * 6, r(7) * 9], rest: 0, lies: tidy ? 0.35 : LIES_S });
    }
    this.count = to;
    this.flash = 1;
    return this.block.pieces.slice(from, Math.min(to, from + 6)).map((p) => p.middle);
  }

  /** Light in the cracks of what would come off next, 0 to 1. */
  promise(much: number): void { this.hint = much; }

  step(dt: number): boolean {
    const n = this.n, was = this.freed, glowed = this.hinted;
    this.freed += (this.count / n - this.freed) * (1 - Math.exp(-dt * 2.2));
    if (Math.abs(this.count / n - this.freed) < 0.0005) this.freed = this.count / n;
    this.hinted += (this.hint - this.hinted) * (1 - Math.exp(-dt * 7));
    if (Math.abs(this.hint - this.hinted) < 0.002) this.hinted = this.hint;
    this.flash = Math.max(0, this.flash - dt * 0.9);
    let moving = this.loose.length > 0 || this.freed !== was || this.hinted !== glowed || this.flash > 0;
    for (const l of this.loose) this.fall(l, dt);
    this.loose = this.loose.filter((l) => l.rest < l.lies + SINKS_S);
    if (moving || this.lit) {
      const reach = this.hinted * 22;
      this.lit = false;
      for (let i = this.count; i < n; i++) {
        const near = i - this.count, glow = Math.max(0, Math.min(1, (reach - near) / 5)) * 0.9 + this.flash * Math.max(0, 1 - near / 9) * 0.7, o = (2 * n + i) * 4;
        if (this.data[o] !== glow) { this.data[o] = glow; this.fresh = true; }
        if (glow > 0) this.lit = true;
      }
      moving ||= false;
    }
    return moving;
  }
  private lit = false;

  private fall(l: Loose, dt: number): void {
    const n = this.n, i = l.piece, p = this.block.pieces[i];
    this.fresh = true;
    if (l.wait > 0) { l.wait -= dt; this.data[(2 * n + i) * 4] = 1; return; }
    const low = this.floor + p.size * 0.32;
    if (l.rest === 0) {
      l.v[1] -= this.gravity * dt;
      for (let k = 0; k < 3; k++) l.at[k] += l.v[k] * dt;
      if (p.middle[1] + l.at[1] < low) {
        l.at[1] = low - p.middle[1];
        if (Math.abs(l.v[1]) < 0.5) l.rest = 0.001;
        l.v = [l.v[0] * RUB, -l.v[1] * BOUNCE, l.v[2] * RUB];
        l.spin = [l.spin[0] * 0.4, l.spin[1] * 0.4, l.spin[2] * 0.4];
      }
      const [x, y, z, w] = l.q, [a, b, c] = l.spin, h = dt / 2, q: Loose["q"] = [x + (a * w + b * z - c * y) * h, y + (b * w + c * x - a * z) * h, z + (c * w + a * y - b * x) * h, w - (a * x + b * y + c * z) * h], long = Math.hypot(...q);
      l.q = [q[0] / long, q[1] / long, q[2] / long, q[3] / long];
    } else {
      l.rest += dt;
      if (l.rest > l.lies) l.at[1] -= (dt / SINKS_S) * p.size * 1.6;
    }
    this.data.set([...l.at, l.rest >= l.lies + SINKS_S ? 0 : 0.985], i * 4);
    this.data.set(l.q, (n + i) * 4);
    this.data[(2 * n + i) * 4] = Math.max(0, this.data[(2 * n + i) * 4] - dt * 2);
  }
}
