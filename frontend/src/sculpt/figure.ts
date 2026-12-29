// What a sculpture is doing: turning into another form, being cut out of its block, coming together slice by slice,
// looking somewhere. Time comes in from outside and nothing is drawn here, so it can be tested without a screen.

import { blockOf, carve, SIDES, SLICES, smooth, type Radii } from "./forms";

const CHANGE_S = 1.15; // from one form to the next
const ARRIVE_S = 1.7;
const TRAIL = 0.6; // how much later the last slice sets off than the first, in shares of the whole
const SWIRL = 0.7; // how far a slice turns on its way
const WOUND = 2.6; // how far the slices are wound up before they arrive
const FALL = 0.5; // and how high they start
const EASY = 5; // how quickly it looks where it should, per second
const CUT = 2.4; // how quickly the stone goes, per second
const RESTS = 1e-3;

const settle = (t: number) => 1 - Math.pow(1 - t, 3);
const part = (whole: number, n: number) => Math.min(1, Math.max(0, whole * (1 + TRAIL) - n * TRAIL));
const blocks = new WeakMap<Radii, Radii>();
const blockFor = (form: Radii) => { let b = blocks.get(form); if (!b) blocks.set(form, (b = blockOf(form))); return b; };

export class Figure {
  /** The stone as it is now. */
  readonly now: Radii = new Float32Array(SLICES * SIDES);
  readonly turn = new Float32Array(SLICES);
  readonly lift = new Float32Array(SLICES);
  readonly solid = new Float32Array(SLICES).fill(1);
  /** The slice being worked on, or -1. */
  at = -1;
  yaw = 0;
  tilt = 0.2;
  /** Where it should look. */
  toYaw = 0;
  toTilt = 0.2;
  /** How much of it is out of the block, on its way to `toShare`. */
  share = 1;
  private toShare = 1;
  private form: Radii | null = null;
  private readonly from: Radii = new Float32Array(SLICES * SIDES);
  private readonly to: Radii = new Float32Array(SLICES * SIDES);
  private change = 1;
  private here = 1;
  private toHere = 1;
  private whirl = 0;

  /** Be this form, this much of it carved. `still`: at once. */
  show(form: Radii, share = 1, still = false): void {
    if (form !== this.form) {
      this.from.set(this.now);
      this.change = this.form && !still ? 0 : 1;
      this.form = form;
      this.share = this.toShare = share;
      this.at = carve(this.to, form, blockFor(form), share);
      if (this.change === 1) this.now.set(this.to);
      return;
    }
    this.toShare = share;
    if (still) this.cut(share);
  }

  /** Come together from the ground up; or, with false, go up in slices. */
  arrive(here = true, from = here ? 0 : 1): void {
    this.here = from;
    this.toHere = here ? 1 : 0;
    this.pose();
  }

  /** A twist runs through it. */
  spin(): void {
    this.whirl = 1;
  }

  /** One moment later. False when nothing moved. */
  step(dt: number): boolean {
    let moved = false;
    const turnBy = (this.toYaw - this.yaw) * (1 - Math.exp(-dt * EASY)), tiltBy = (this.toTilt - this.tilt) * (1 - Math.exp(-dt * EASY));
    if (Math.abs(this.toYaw - this.yaw) > RESTS || Math.abs(this.toTilt - this.tilt) > RESTS) { this.yaw += turnBy; this.tilt += tiltBy; moved = true; }
    if (Math.abs(this.toShare - this.share) > RESTS) {
      this.cut(this.share + (this.toShare - this.share) * (1 - Math.exp(-dt * CUT)));
      moved = true;
    } else if (this.share !== this.toShare) this.cut(this.toShare);
    if (this.change < 1) {
      this.change = Math.min(1, this.change + dt / CHANGE_S);
      for (let i = 0; i < SLICES; i++) {
        const t = smooth(part(this.change, 1 - i / SLICES)); // from the top down
        for (let j = i * SIDES; j < (i + 1) * SIDES; j++) this.now[j] = this.from[j] + (this.to[j] - this.from[j]) * t;
      }
      moved = true;
    }
    if (this.here !== this.toHere) {
      this.here = this.toHere ? Math.min(1, this.here + dt / ARRIVE_S) : Math.max(0, this.here - (dt / ARRIVE_S) * 1.6);
      moved = true;
    }
    if (this.whirl > 0) { this.whirl = Math.max(0, this.whirl - dt / CHANGE_S); moved = true; }
    if (moved) this.pose();
    return moved;
  }

  /** Nothing left to do but look around. */
  get settled(): boolean {
    return this.change === 1 && this.here === this.toHere && this.whirl === 0;
  }

  private cut(share: number): void {
    this.share = share;
    if (!this.form) return;
    this.at = carve(this.to, this.form, blockFor(this.form), share);
    if (this.change === 1) this.now.set(this.to);
  }

  private pose(): void {
    for (let i = 0; i < SLICES; i++) {
      const h = i / SLICES, changing = this.change < 1 ? Math.sin(Math.PI * part(this.change, 1 - h)) * SWIRL : 0;
      const q = part(this.here, h), away = 1 - settle(q), wave = this.whirl > 0 ? Math.sin(Math.PI * part(1 - this.whirl, h)) * WOUND * 0.5 : 0;
      this.turn[i] = changing + away * WOUND + wave;
      this.lift[i] = away * FALL;
      this.solid[i] = Math.min(1, q * 3);
    }
  }
}
