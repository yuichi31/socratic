// What a sculpture is doing: turning into another form, being smoothed out of its planes, coming together slice by
// slice, looking somewhere. Time comes in from outside and nothing is drawn here, so it can be tested without a screen.

import { finished, planesOf, type Corners } from "./planes";
import { ends, mix, SIDES, SLICES, smooth, type Radii } from "./slices";

const CHANGE_S = 1.15; // from one form to the next
const ARRIVE_S = 1.7;
const TRAIL = 0.6; // how much later the last slice sets off than the first, in shares of the whole
const SWIRL = 0.7; // how far a slice turns on its way
const WOUND = 2.6; // how far the slices are wound up before they arrive
const FALL = 0.5; // and how high they start
const EASY = 5; // how quickly it looks where it should, per second
const CUT = 2.4; // how quickly the stone gets smooth, per second
const RESTS = 1e-3;

const settle = (t: number) => 1 - Math.pow(1 - t, 3);
const part = (whole: number, n: number) => Math.min(1, Math.max(0, whole * (1 + TRAIL) - n * TRAIL));

/** A form as it stands: smooth, set out in planes, and from where to where it goes. */
interface Stand { form: Radii; planes: Radii; corners: Corners; low: number; high: number }
const standOf = (form: Radii): Stand => { const { radii, corners } = planesOf(form), [low, high] = ends(form); return { form, planes: radii, corners, low, high }; };

export class Figure {
  /** The stone as it is now, and its planes. */
  readonly now: Radii = new Float32Array(SLICES * SIDES);
  corners: Corners = new Float32Array(0);
  readonly turn = new Float32Array(SLICES);
  readonly lift = new Float32Array(SLICES);
  readonly solid = new Float32Array(SLICES).fill(1);
  /** The slice above which it is smooth, or -1 when all of it is. */
  front = -1;
  yaw = 0;
  tilt = 0.2;
  /** Where it should look. */
  toYaw = 0;
  toTilt = 0.2;
  /** How much of it is smooth, on its way to `toShare`. */
  share = 1;
  private toShare = 1;
  private was: Stand | null = null;
  private is: Stand | null = null;
  private readonly smoothed = new Float32Array(SLICES);
  private change = 1;
  private here = 1;
  private toHere = 1;
  private whirl = 0;
  private touched = false; // changed at once, and not seen yet

  /** Be this form, this much of it smooth. `still`: at once. */
  show(form: Radii, share = 1, still = false): void {
    if (form !== this.is?.form) {
      const next = standOf(form);
      this.was = !this.is || still ? next : this.change === 1 ? this.is : this.stand();
      this.change = this.is && !still ? 0 : 1;
      this.is = next;
    }
    this.toShare = share;
    if (still) this.share = share;
    if (still || !this.corners.length) { if (!this.corners.length) this.share = share; this.shape(); this.touched = true; }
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
    let looks = this.touched, reshapes = false, poses = false;
    this.touched = false;
    if (Math.abs(this.toYaw - this.yaw) > RESTS || Math.abs(this.toTilt - this.tilt) > RESTS) {
      const near = 1 - Math.exp(-dt * EASY);
      this.yaw += (this.toYaw - this.yaw) * near;
      this.tilt += (this.toTilt - this.tilt) * near;
      looks = true;
    }
    if (this.share !== this.toShare) {
      this.share = Math.abs(this.toShare - this.share) > RESTS ? this.share + (this.toShare - this.share) * (1 - Math.exp(-dt * CUT)) : this.toShare;
      reshapes = true;
    }
    if (this.change < 1) { this.change = Math.min(1, this.change + dt / CHANGE_S); reshapes = poses = true; }
    if (this.here !== this.toHere) { this.here = this.toHere ? Math.min(1, this.here + dt / ARRIVE_S) : Math.max(0, this.here - (dt / ARRIVE_S) * 1.6); poses = true; }
    if (this.whirl > 0) { this.whirl = Math.max(0, this.whirl - dt / CHANGE_S); poses = true; }
    if (reshapes) this.shape();
    if (poses) this.pose();
    return looks || reshapes || poses;
  }

  /** How much of what stands there is this form, 0 to 1. */
  partOf(form: Radii): number {
    const on = smooth(this.change);
    return (this.is?.form === form ? on : 0) + (this.was?.form === form && this.was !== this.is ? 1 - on : 0);
  }

  /** Nothing left to do but look around. */
  get settled(): boolean {
    return this.change === 1 && this.here === this.toHere && this.whirl === 0 && this.share === this.toShare;
  }

  /** Whole: no slice is out of its place. */
  get whole(): boolean {
    return this.here === 1;
  }

  /** How far a slice is on its way from one form to the next: the top goes first. */
  private along(height: number): number {
    return smooth(part(this.change, 1 - height));
  }

  /** As it stands in the middle of a change, to set off from there. */
  private stand(): Stand {
    const { was, is } = this, form = new Float32Array(SLICES * SIDES), planes = new Float32Array(SLICES * SIDES), corners = Float32Array.from(this.corners);
    for (let i = 0; i < SLICES; i++) for (let t = this.along(i / SLICES), j = i * SIDES; j < (i + 1) * SIDES; j++) { form[j] = mix(was!.form[j], is!.form[j], t); planes[j] = mix(was!.planes[j], is!.planes[j], t); }
    return { form, planes, corners, low: mix(was!.low, is!.low, this.change), high: mix(was!.high, is!.high, this.change) };
  }

  private shape(): void {
    const { was, is, change } = this;
    if (!was || !is) return;
    const on = smooth(change);
    this.front = finished(this.smoothed, mix(was.low, is.low, on), mix(was.high, is.high, on), this.share);
    for (let i = 0; i < SLICES; i++) {
      const t = change === 1 ? 1 : this.along(i / SLICES), s = this.smoothed[i];
      for (let j = i * SIDES; j < (i + 1) * SIDES; j++) {
        const plane = t === 1 ? is.planes[j] : mix(was.planes[j], is.planes[j], t), form = t === 1 ? is.form[j] : mix(was.form[j], is.form[j], t);
        this.now[j] = plane + (form - plane) * s;
      }
    }
    if (this.corners.length !== is.corners.length) this.corners = new Float32Array(is.corners.length);
    for (let c = 0; c < is.corners.length; c += 2) {
      const t = change === 1 ? 1 : this.along((is.corners[c + 1] + 1) / 2);
      this.corners[c] = mix(was.corners[c], is.corners[c], t);
      this.corners[c + 1] = mix(was.corners[c + 1], is.corners[c + 1], t);
    }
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
