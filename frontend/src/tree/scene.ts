// The tree as a hill that stands there: the camera, taking hold of it, and time. What stands where is in grove.ts, what it
// is made of in hill.ts; the room draws it (world/), and the names over it are buttons that Stand.tsx keeps in place.

import type { SkillTreeData, TreeSkill } from "../api";
import { lessMotion } from "../ui/motion";
import type { Built } from "../world/mason";
import type { Scene } from "../world/scene";
import { fitted, type Grove, RISE, seen, TILT, type View } from "./grove";
import { build, type Colours, coloursOf, has, hill, type Moment, type Name, namesOf } from "./hill";

const LOWEST = 0.14, HIGHEST = 1.2; // above the horizon
const PX_PER_RAD = 210, FASTEST = 7, WINDS_DOWN = 2.1;
const EASY = 4.6, GENTLE = 1.55, ARRIVES_S = 2.6; // how quickly the camera gets where it is going, per second; the first time it takes its time
const SWAY = 0.075, SWAYS_S = 60, SWAY_PACE = 0.4; // it turns a little to and fro by itself, until you touch it
const NEAREST = 3.4, FURTHEST = 0.55; // of the zoom that shows all of it
const TAP_PX = 5;
const RISE_S = 0.9, ROW_S = 0.15; // how it comes up, row after row

export interface Showing { picked: string | null; asking: string | null; hover: string | null }

export class TreeScene {
  private grove: Grove | null = null;
  private tree: SkillTreeData | null = null;
  private by = new Map<string, TreeSkill>();
  private show: Showing = { picked: null, asking: null, hover: null };
  private rests: Set<string> | null = null; // what the picked skill rests on
  private view: View = { yaw: 0, tilt: TILT, k: 1, z: 0, x: 0 };
  private to: View = { yaw: 0, tilt: TILT, k: 1, z: 0, x: 0 };
  private all = 1; // the zoom that shows all of it
  private w = 0;
  private h = 0;
  private arriving = ARRIVES_S; private touched = false;
  private born = 0; // seconds since it began to come up
  private sun = 0;

  private push = 0;
  private drifts = SWAYS_S;
  private frame = 0;
  private last = 0;
  private colours: Colours = coloursOf();
  private built: Built | null = null; private builtOf = ""; // and what it was built for
  private held = new Map<number, { x: number; y: number; t: number }>();
  private gone = 0; // pixels moved since the press
  private spread = 0; // between two fingers
  private readonly watch: ResizeObserver;
  private readonly theme: MutationObserver;

  /** `box` holds the picture and the names over it: it can be taken hold of anywhere. */
  constructor(private readonly world: Scene, private readonly box: HTMLElement, private readonly hold: HTMLElement, private readonly hear: { /** `k`: pixels per unit. */ onNames: (names: Name[], k: number) => void; onPick: (id: string | null) => void }) {
    world.nudge = () => this.wake();
    this.watch = new ResizeObserver(([e]) => {
      const first = !this.w; // the tree may be there before its size is known
      this.w = e.contentRect.width;
      this.h = e.contentRect.height;
      this.fit(first);
      if (first) this.fromTheSummit();
      this.wake();
    });
    this.watch.observe(hold);
    this.theme = new MutationObserver(() => { this.colours = coloursOf(); this.builtOf = ""; this.wake(); });
    this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-black", "data-tone", "data-contrast", "data-stone", "style"] });
    box.addEventListener("pointerdown", this.down);
    box.addEventListener("pointermove", this.move);
    box.addEventListener("pointerup", this.up);
    box.addEventListener("pointercancel", this.up);
    box.addEventListener("click", this.click, true);
    box.addEventListener("wheel", this.wheel, { passive: false });
    hold.addEventListener("keydown", this.key);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.theme.disconnect();
    this.box.removeEventListener("pointerdown", this.down);
    this.box.removeEventListener("pointermove", this.move);
    this.box.removeEventListener("pointerup", this.up);
    this.box.removeEventListener("pointercancel", this.up);
    this.box.removeEventListener("click", this.click, true);
    this.box.removeEventListener("wheel", this.wheel);
    this.hold.removeEventListener("keydown", this.key);
    this.world.nudge = () => undefined;
    this.frame = -1;
  }

  setTree(tree: SkillTreeData, grove: Grove): void {
    const first = this.tree === null;
    this.tree = tree;
    this.grove = grove;
    this.by = new Map(tree.skills.map((s) => [s.id, s]));
    this.builtOf = "";
    if (first) {
      const next = tree.next_id && grove.spots.get(tree.next_id);
      if (next && !next.goal) this.view.yaw = this.to.yaw = next.angle * 0.3; // the way on, a little nearer
      if (lessMotion()) this.born = 99;
    }
    this.fit(first);
    if (first) this.fromTheSummit();
    this.wake();
  }

  set(show: Showing): void {
    const moved = show.picked !== this.show.picked;
    this.show = show;
    const id = show.picked ?? show.hover, out = new Set<string>();
    const down = (i: string) => { if (!out.has(i) && this.by.has(i)) { out.add(i); this.by.get(i)!.needs.forEach(down); } };
    if (id) down(id);
    this.rests = out.size ? out : null;
    if (moved && show.picked) this.lookAt(show.picked); else if (moved) this.fit(false);
    if (show.asking && !moved) this.lookAt(show.asking);
    this.wake();
  }

  /** Turn it so that this skill is in front, and come to its height. */
  lookAt(id: string): void {
    const s = this.grove?.spots.get(id);
    if (!s) return;
    this.drifts = 0;
    this.push = 0;
    if (Math.hypot(s.x, s.y) > 1) this.to.yaw = this.view.yaw + Math.atan2(Math.sin(s.angle - this.view.yaw), Math.cos(s.angle - this.view.yaw));
    const all = fitted(this.grove!, this.w, this.h, this.to.tilt);
    this.to.k = Math.max(this.to.k, Math.min(1.1, all.k * 1.35));
    this.to.z = s.z - Math.hypot(s.x, s.y) * Math.tan(this.to.tilt) * 0.8;
    this.wake();
  }

  zoom(by: number): void {
    this.to.k = Math.min(this.all * NEAREST, Math.max(this.all * FURTHEST, this.to.k * by));
    this.keepIn();
    this.wake();
  }

  showAll(): void {
    this.to.tilt = TILT;
    this.fit(false);
    this.wake();
  }

  private fit(still: boolean): void {
    if (!this.grove || !this.w) return;
    const all = fitted(this.grove, this.w, this.h, this.to.tilt);
    this.all = all.k;
    if (this.show.picked && !still) return;
    Object.assign(this.to, all);
    if (still) Object.assign(this.view, all);
  }

  /** The first look: close to the goal, then back and round until all of the way there is in sight. */
  private fromTheSummit(): void {
    if (!this.grove || !this.w || lessMotion() || this.show.picked) return;
    const { view, to } = this;
    Object.assign(view, { k: to.k * 2.1, z: this.grove.top - (this.h * 0.36) / (to.k * 2.1), tilt: 0.16, yaw: to.yaw - 1.1 });
  }

  /** The tree can't be pushed off the screen. */
  private keepIn(): void {
    const { ground, top } = this.grove!, half = this.h / 2 / this.to.k;
    const low = ground - this.grove!.radius * Math.tan(this.to.tilt) * 0.8;
    this.to.z = Math.min(Math.max(top, low + half) - half * 0.3, Math.max(Math.min(low, top - half) + half * 0.3, this.to.z));
  }

  // --- taking hold of it ---

  private readonly down = (e: PointerEvent) => {
    if (e.button || (e.target as Element).closest(".map-tools")) return;
    this.held.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
    this.gone = 0;
    this.push = 0;
    this.drifts = 0;
    this.touched = true;
    this.spread = this.apart();
  };
  private apart(): number {
    const [a, b] = [...this.held.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
  private readonly move = (e: PointerEvent) => {
    const was = this.held.get(e.pointerId);
    if (!was) return;
    const dx = e.clientX - was.x, dy = e.clientY - was.y, dt = Math.max(0.004, (e.timeStamp - was.t) / 1000);
    this.held.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
    this.gone += Math.hypot(dx, dy);
    if (this.gone < TAP_PX) return;
    if (!this.box.hasPointerCapture(e.pointerId)) this.box.setPointerCapture(e.pointerId); // only now, so that a press on a name stays one
    if (this.held.size > 1) {
      const now = this.apart();
      if (this.spread) this.zoom(now / this.spread);
      this.view.k = this.to.k;
      this.spread = now;
      return;
    }
    // Sideways turns it. Up and down goes along it when it is bigger than the screen, and leans over it when it isn't.
    this.view.yaw -= dx / PX_PER_RAD;
    this.to.yaw = this.view.yaw;
    this.push = Math.max(-FASTEST, Math.min(FASTEST, this.push * 0.7 - (dx / PX_PER_RAD / dt) * 0.3));
    if (this.to.k > this.all * 1.12) { this.to.z += dy / this.to.k; this.keepIn(); this.view.z = this.to.z; }
    else this.to.tilt = this.view.tilt = Math.min(HIGHEST, Math.max(LOWEST, this.view.tilt + dy / 420));
    this.wake();
  };
  private readonly up = (e: PointerEvent) => {
    if (!this.held.delete(e.pointerId)) return;
    this.spread = 0;
    if (Math.abs(this.push) < 0.05 || lessMotion()) this.push = 0;
    if (this.gone < TAP_PX && e.target === this.hold) { this.push = 0; this.hear.onPick(this.under(e.offsetX, e.offsetY)); }
    this.wake();
  };
  /** Letting go of a name after turning the tree by it is not a press on it. */
  private readonly click = (e: MouseEvent) => { if (this.gone >= TAP_PX) { e.stopPropagation(); e.preventDefault(); this.gone = 0; } };
  private readonly wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.drifts = 0;
    this.zoom(Math.exp(-e.deltaY * 0.0014));
  };
  private readonly key = (e: KeyboardEvent) => {
    const turn = { ArrowLeft: 0.35, ArrowRight: -0.35 }[e.key], go = { ArrowUp: RISE, ArrowDown: -RISE }[e.key];
    if (turn) this.to.yaw += turn; else if (go) { this.to.z += go; this.keepIn(); } else if (e.key === "+" || e.key === "=") this.zoom(1.3); else if (e.key === "-") this.zoom(1 / 1.3); else return;
    e.preventDefault();
    this.drifts = 0;
    this.wake();
  };

  /** The stone at a place on the screen, the nearest first. */
  under(x: number, y: number): string | null {
    if (!this.grove) return null;
    const hits = [...this.grove.spots.values()].map((s) => ({ s, at: seen(s, this.view, this.w, this.h) })).filter(({ s, at }) => Math.hypot((x - at.x) * 1.35, y - at.y) < s.size * at.s);
    return hits.sort((a, b) => a.at.far - b.at.far)[0]?.s.id ?? null;
  }

  // --- time ---

  private wake(): void {
    if (this.frame === 0) { this.last = 0; this.frame = requestAnimationFrame(this.tick); }
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    const dt = Math.min(0.05, this.last ? (time - this.last) / 1000 : 0.016), { view, to } = this;
    this.last = time;
    const near = lessMotion() ? 1 : 1 - Math.exp(-dt * (this.arriving > 0 && !this.touched ? GENTLE + (EASY - GENTLE) * (1 - this.arriving / ARRIVES_S) ** 2 : EASY));
    this.arriving -= dt;
    if (this.drifts > 0 && !lessMotion() && !this.held.size) { this.drifts -= dt; to.yaw += Math.cos((SWAYS_S - this.drifts) * SWAY_PACE) * SWAY * dt; }
    if (!this.held.size && Math.abs(this.push) > 0.01) { this.push *= Math.exp(-dt * WINDS_DOWN); to.yaw += this.push * dt; view.yaw += this.push * dt; }
    let far = 0;
    for (const n of ["yaw", "tilt", "k", "z", "x"] as const) { const off = to[n] - view[n]; view[n] += off * near; far = Math.max(far, Math.abs(off) * (n === "z" || n === "x" ? 0.01 : 1)); }
    const rows = this.grove?.terraces.length ?? 0, rising = this.born < RISE_S + ROW_S * (rows + 3);
    if (rising) this.born += dt;
    const know = this.tree ? this.tree.skills.filter(has).length / this.tree.skills.length : 0;
    this.sun += (know - this.sun) * (lessMotion() ? 1 : 1 - Math.exp(-dt * 1.4));
    const late = this.draw(dt);
    if (late || rising || far > 0.0006 || Math.abs(this.push) > 0.01 || Math.abs(know - this.sun) > 0.002 || (this.drifts > 0 && !lessMotion())) this.frame = requestAnimationFrame(this.tick); else this.last = 0;
  };

  /** Where to go on: what is being asked about, or the next skill. */
  private get here(): string | null {
    return this.show.asking ?? this.tree?.next_id ?? null;
  }

  /** How much of a row has come up. */
  private risen(row: number): number {
    const t = Math.min(1, Math.max(0, (this.born - row * ROW_S) / RISE_S));
    return 1 - Math.pow(1 - t, 3);
  }

  /** What the picked skill doesn't rest on steps back; under the pointer only a little. */
  private get dimmed(): number {
    return this.show.picked ? 0.5 : 0.24;
  }

  private draw(dt: number): boolean {
    if (!this.grove || !this.tree || !this.w) return false;
    const { grove, tree, view, by, rests, here } = this, chosen = rests ? [...rests].join(" ") : "";
    const m: Moment = { tree, view, by, rests, here, colours: this.colours, box: this.hold.getBoundingClientRect(), dimmed: this.dimmed, sun: this.sun, risen: (row) => this.risen(row) };
    const of = `${here} ${chosen} ${this.risen(grove.terraces.length + 2) < 1 ? this.born : ""}`;
    if (!this.built || of !== this.builtOf) { this.built = build(m, grove); this.builtOf = of; }
    const moves = this.world.perform(hill(m, grove, this.built), dt);
    this.hear.onNames(namesOf(m, grove), view.k);
    return moves;
  }
}
