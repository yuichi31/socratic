// The map in motion: where we look from, what is being dragged, and one frame after another for as long as anything
// moves. It knows nothing of React; Landscape.tsx tells it what to show and hears what was touched.

import { DEFAULTS } from "../settings/schema";
import { lessMotion } from "../ui/motion";
import type { Built } from "../world/mason";
import type { Scene as World } from "../world/scene";
import { build, garden, type Moment as Garden, type Stones, stonesOf } from "./garden";
import { STATUE, TOP, type Bead, type Land } from "./land";
import { hereAt, upright } from "./moment";
import { paint, palette, type Moment, type Palette, type Spot } from "./paint";
import { fit, hold, Lens, mix, round, type Look } from "./view";

export interface Shown {
  mode: "2d" | "3d";
  /** Keep this angle: dragging moves the map instead of turning it, and nothing stirs. */
  frozen: boolean;
  trees: boolean;
  picked: string | null;
  hover: string | null;
  focus: string | null;
  lit: ReadonlySet<string> | null;
  bridges: Moment["bridges"];
}
export interface Heard { onPick: (key: string | null) => void; onHover: (key: string | null) => void }
/** Where someone was looking, to come back to. */
export interface Stay { look: Look; angle: { yaw: number; tilt: number }; touched: boolean }

const CLICK_PX = 5; // a pointer that travelled further was dragging
const REACH_PX = 9, REACH_TOUCH_PX = 18;
const GLIDE_MS = 1300, FOLD_MS = 1900;
const START = { yaw: DEFAULTS.map.yaw, tilt: DEFAULTS.map.tilt };
const LEAST_TILT = 0.12; // in 3D it never goes quite flat: that is what 2D is for
const TURN = 0.0062, NOD = 0.0036; // per pixel dragged
const FRICTION = 3.6;
const PULL = { back: 62, drag: 8.5, far: 14 };
const ARRIVAL_S = 3;
const ROOM: readonly [number, number, number, number] = [52, 34, 104, 34]; // names at the front, and the tools below them

export class Scene {
  private readonly ctx: CanvasRenderingContext2D;
  private look: Look = { x: 0, y: 0, k: 1, yaw: 0, tilt: 0 };
  private angle = { ...START }; // of 3D, while we are in 2D
  private land: Land | null = null;
  private show: Shown = { mode: "3d", frozen: false, trees: true, picked: null, hover: null, focus: null, lit: null, bridges: [] };
  private pal: Palette;
  private w = 1; private h = 1; private eye = 2000; private whole = 1;
  private tween: { from: Look; to: Look; start: number; ms: number } | null = null;
  private speed = { yaw: 0, tilt: 0, x: 0, y: 0 };
  private pulled = new Map<string, { x: number; y: number; z: number; vx: number; vy: number; vz: number }>();
  private held: string | null = null;
  private stones: Stones = stonesOf(); private built: Built | null = null; private builtOf = ""; // what it was built for
  private springs: { a: string; b: string; g: number }[] = [];
  private labels = new Map<string, number>();
  private spots: Spot[] = [];
  private age = 0; private trees = 1;
  private frame = 0; private last = 0;
  private touched = false; // the student has moved the map: resizing leaves it where it is
  private before: { look: Look; touched: boolean } | null = null; // where it was when something was picked: there it goes back to
  private opened = false;
  private readonly watch: ResizeObserver; private readonly theme: MutationObserver;
  private readonly off: () => void;

  /** `first`: the angle to open at, when there is nowhere to come back to. */
  constructor(/** Where it stands. Without it there is only the flat map. */ private readonly world: World | null, private readonly canvas: HTMLCanvasElement, private readonly heard: Heard, stay: Stay | null, private readonly first = START) {
    this.ctx = canvas.getContext("2d")!;
    this.pal = palette(canvas.parentElement!);
    this.dress();
    if (world) world.nudge = () => this.wake();
    this.angle = { ...first };
    if (stay) {
      this.look = stay.look; this.angle = stay.angle; this.touched = stay.touched;
      this.opened = true;
      this.age = 99;
    }
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(canvas.parentElement!);
    this.theme = new MutationObserver(() => { this.dress(); this.wake(); });
    this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-black", "data-tone", "data-contrast", "data-stone", "data-reading", "data-letters", "data-calm", "style"] });
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn, options);
      return () => canvas.removeEventListener(type, fn, options);
    };
    const offs = [
      on("pointerdown", (e) => this.down(e)), on("pointermove", (e) => this.move(e)), on("pointerup", (e) => this.up(e)), on("pointercancel", (e) => this.up(e)),
      on("pointerleave", () => { if (!this.fingers.size) this.heard.onHover(null); }), on("contextmenu", (e) => e.preventDefault()), on("dblclick", (e) => this.zoomAt(1.9, e.offsetX, e.offsetY, true)),
      on("wheel", (e) => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0015)), e.offsetX, e.offsetY); }, { passive: false }),
      on("keydown", (e) => this.key(e)),
    ];
    this.off = () => offs.forEach((o) => o());
  }

  private dress(): void {
    this.pal = palette(this.canvas.parentElement!);
    this.stones = stonesOf();
    this.builtOf = "";
  }

  destroy(): Stay {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.theme.disconnect();
    this.off();
    if (this.world) this.world.nudge = () => undefined;
    return { look: this.tween?.to ?? this.look, angle: this.angle, touched: this.touched };
  }

  /** How it is held now, or will be once it has come to rest. */
  held3d(): { yaw: number; tilt: number } {
    const { yaw, tilt } = this.tween?.to ?? this.look;
    return this.show.mode === "3d" ? { yaw, tilt: Math.max(LEAST_TILT, tilt) } : this.angle;
  }

  // --- what to show ---

  setLand(land: Land): void {
    this.land = land;
    this.eye = 1.35 * Math.max(land.box.w, land.box.h * 1.5, 900);
    this.springs = this.show.bridges.map((l) => ({ a: l.a, b: l.b, g: PULL.far }));
    this.builtOf = "";
    this.resize();
  }

  set(next: Shown): void {
    const was = this.show;
    this.show = next;
    if (was.bridges !== next.bridges && this.land) this.springs = next.bridges.map((l) => ({ a: l.a, b: l.b, g: PULL.far }));
    if (this.opened && was.mode !== next.mode) this.fold();
    else if (was.picked && !next.picked && this.before) { this.goTo(this.before.look, GLIDE_MS); this.touched = this.before.touched; this.before = null; }
    if (!was.frozen && next.frozen) this.speed = { yaw: 0, tilt: 0, x: 0, y: 0 };
    if (was.trees !== next.trees && !this.touched) this.goTo(this.all(), FOLD_MS);
    this.wake();
  }

  private points() {
    const { land } = this;
    if (!land) return [{ x: 0, y: 0, z: 0 }];
    const tall = this.show.mode === "3d" ? 1 : 0;
    return [...land.isles, ...(this.show.trees ? land.groves : [])].flatMap((p) => [
      ...Array.from({ length: 8 }, (_, i) => ({ x: p.x + p.r * Math.cos((i * Math.PI) / 4), y: p.y + p.r * Math.sin((i * Math.PI) / 4), z: 0 })),
      { x: p.x, y: p.y, z: tall * (TOP + 2 * STATUE) },
    ]).concat({ x: 0, y: 0, z: 0 });
  }

  private all(angle = { yaw: this.look.yaw, tilt: this.look.tilt }): Look {
    const room: typeof ROOM = this.w < 520 ? [30, 14, 88, 14] : ROOM;
    const to = fit(this.points(), angle, this.w, this.h, this.eye, room);
    this.whole = to.k;
    return to;
  }

  showAll(): void {
    this.touched = false;
    this.before = null;
    this.goTo(this.all(this.show.mode === "3d" && !this.show.frozen ? START : { yaw: this.look.yaw, tilt: this.look.tilt }), GLIDE_MS);
  }

  /** From one pose to the other: the page lies down, or its cut-outs stand up. */
  private fold(): void {
    if (this.show.mode === "2d") {
      if (!this.tween) this.angle = { yaw: this.look.yaw, tilt: Math.max(LEAST_TILT, this.look.tilt) };
      const upright = Math.round(this.look.yaw / (2 * Math.PI)) * 2 * Math.PI;
      this.goTo(this.pose({ yaw: upright, tilt: 0 }), FOLD_MS);
    } else this.goTo(this.pose(this.angle), FOLD_MS);
  }
  private pose(angle: { yaw: number; tilt: number }): Look {
    return this.touched ? { ...this.look, ...angle } : this.all(angle);
  }

  /** Come closer to something, without leaving this angle. */
  lookAt(key: string): void {
    const { land } = this;
    if (!land) return;
    const isle = land.isles.find((i) => i.id === key), grove = land.groves.find((g) => g.id === key || g.sprouts.some((p) => p.key === key)), bead = land.beads.get(key);
    const { yaw, tilt } = this.tween?.to ?? this.look, room = [70, 50, 90, 50] as const;
    this.before ??= { look: this.tween?.to ?? { ...this.look }, touched: this.touched };
    this.touched = true;
    const plot = isle ?? grove;
    if (plot) {
      const pts = Array.from({ length: 12 }, (_, i) => ({ x: plot.x + plot.r * Math.cos((i * Math.PI) / 6), y: plot.y + plot.r * Math.sin((i * Math.PI) / 6), z: 0 })).concat({ x: plot.x, y: plot.y, z: tilt * (TOP + 2 * STATUE) });
      return this.goTo(fit(pts, { yaw, tilt }, this.w, this.h, this.eye, room, Math.max(1.35, this.whole)), GLIDE_MS);
    }
    if (!bead) return;
    // Behind its sculpture it wouldn't be seen: walk round.
    const home = land.isles[bead.isles[0]], turn = this.show.mode === "3d" && !this.show.frozen ? round(yaw, bead.x - home.x, bead.y - home.y) : yaw;
    this.goTo({ x: mix(home.x, bead.x, 0.6), y: mix(home.y, bead.y, 0.6), yaw: turn, tilt, k: Math.max(Math.min(this.look.k, 1.9), Math.min(1.15, this.whole * 1.7)) }, GLIDE_MS);
  }

  /** By hand: from now on it stays where it is put. */
  private moved(): void {
    this.touched = true;
    this.before = null;
  }

  zoom(by: number): void {
    this.zoomAt(by, this.w / 2, this.h / 2, true);
  }
  private zoomAt(by: number, px: number, py: number, glide = false): void {
    this.moved();
    const from = this.tween && glide ? this.tween.to : this.look, k = Math.min(3.2, Math.max(this.whole * 0.5, from.k * by));
    const p = new Lens(from, this.w, this.h, this.eye).ground(px, py), to = hold(p, px, py, { ...from, k }, this.w, this.h, this.eye);
    if (glide) return this.goTo(to, 620);
    this.tween = null;
    this.look = to;
    this.wake();
  }

  private goTo(to: Look, ms: number): void {
    this.speed = { yaw: 0, tilt: 0, x: 0, y: 0 };
    if (lessMotion()) { this.look = to; this.tween = null; } else this.tween = { from: { ...this.look }, to, start: performance.now(), ms };
    this.wake();
  }

  private resize(): void {
    const box = this.canvas.parentElement!.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!box.width || !box.height) return;
    this.w = box.width;
    this.h = box.height;
    this.canvas.width = Math.round(box.width * dpr);
    this.canvas.height = Math.round(box.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.land) return;
    const to = this.all(this.show.mode === "3d" ? (this.opened ? { yaw: this.look.yaw, tilt: this.look.tilt } : this.first) : { yaw: 0, tilt: 0 });
    if (!this.opened) { // it arrives flat, and what is on it stands up
      this.opened = true;
      if (lessMotion()) { this.look = to; this.age = 99; } else {
        this.look = this.all({ yaw: 0, tilt: 0 });
        this.whole = to.k;
        if (this.show.mode === "3d") this.tween = { from: { ...this.look }, to, start: performance.now() + 550, ms: 2300 };
      }
    } else if (!this.touched && !this.tween) this.look = to;
    this.wake();
  }

  // --- frames ---

  private wake(): void {
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame((t) => this.draw(t));
  }

  private draw(now: number): void {
    this.frame = 0;
    if (!this.land) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000)), calm = lessMotion();
    this.last = now;
    this.age = calm ? 99 : this.age + dt;

    if (this.tween) {
      const t = Math.min(1, Math.max(0, (now - this.tween.start) / this.tween.ms)), s = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2, { from, to } = this.tween;
      this.look = { x: mix(from.x, to.x, s), y: mix(from.y, to.y, s), k: from.k * (to.k / from.k) ** s, yaw: mix(from.yaw, to.yaw, s), tilt: mix(from.tilt, to.tilt, s) };
      if (t >= 1) this.tween = null;
    }
    const v = this.speed, gliding = Math.abs(v.yaw) + Math.abs(v.tilt) + (Math.abs(v.x) + Math.abs(v.y)) / 300 > 0.004;
    if (gliding && !this.fingers.size) {
      this.look = { ...this.look, yaw: this.look.yaw + v.yaw * dt, tilt: Math.min(1, Math.max(LEAST_TILT * Number(this.show.mode === "3d"), this.look.tilt + v.tilt * dt)), x: this.look.x + v.x * dt, y: this.look.y + v.y * dt };
      const f = Math.exp(-FRICTION * dt);
      this.speed = { yaw: v.yaw * f, tilt: v.tilt * f, x: v.x * f, y: v.y * f };
    }
    const jelly = this.stretch(dt), trees = this.show.trees ? 1 : 0;
    this.trees += calm ? trees - this.trees : (trees - this.trees) * (1 - Math.exp(-dt * 4));
    if (Math.abs(trees - this.trees) < 0.004) this.trees = trees;

    const lens = new Lens(this.look, this.w, this.h, this.eye), { picked, hover, focus, lit, bridges } = this.show;
    const late = this.stand(dt);
    this.spots = paint(this.ctx, this.land, lens, this.pal, { age: this.age, pulled: this.pulled, lit, picked, hover, focus, trees: this.trees, labels: this.labels, dt: calm ? 9 : dt, bridges });
    const naming = [...this.labels.values()].some((a) => a > 0 && a < 1);
    if (late || this.tween || gliding || jelly || naming || this.age < ARRIVAL_S || this.trees !== trees || this.fingers.size) this.frame = requestAnimationFrame((t) => this.draw(t));
  }

  /** The garden under the names. True while something in it moves by itself. */
  private stand(dt: number): boolean {
    const { world, land, look, eye, stones, pulled, age, trees } = this, { lit } = this.show;
    if (!world || !land) return false;
    if (upright(look.tilt) <= 0) return false; // only the flat map is to be seen
    const m: Garden = { land, look, eye, stones, pulled, age, trees, lit, box: this.canvas.getBoundingClientRect(), here: hereAt(age, trees), part: (id) => world.known(id) };
    const of = `${lit ? [...lit].join(" ") : ""} ${trees} ${eye} ${age < ARRIVAL_S ? age : ""} ${pulled.size ? age : ""}`;
    if (!this.built || of !== this.builtOf || pulled.size) { this.built = build(m); this.builtOf = of; }
    return world.perform(garden(m, this.built), dt);
  }

  /** Beads hang on springs: to their own place, and along the strings to each other. */
  private stretch(dt: number): boolean {
    if (!this.pulled.size) return false;
    const zero = { x: 0, y: 0, z: 0 }, steps = Math.max(1, Math.round(dt * 240)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const force = new Map<string, { x: number; y: number; z: number }>();
      for (const [id, p] of this.pulled) force.set(id, { x: -PULL.back * p.x - PULL.drag * p.vx, y: -PULL.back * p.y - PULL.drag * p.vy, z: -PULL.back * p.z - PULL.drag * p.vz });
      for (const { a, b, g } of this.springs) {
        const p = this.pulled.get(a), q = this.pulled.get(b);
        if (!p && !q) continue;
        const u = p ?? zero, w = q ?? zero, f = { x: (w.x - u.x) * g, y: (w.y - u.y) * g, z: (w.z - u.z) * g };
        for (const [id, sign] of [[a, 1], [b, -1]] as const) {
          let mine = force.get(id);
          if (!mine) {
            if (Math.hypot(f.x, f.y, f.z) < 6) continue;
            this.pulled.set(id, { ...zero, vx: 0, vy: 0, vz: 0 });
            force.set(id, (mine = { ...zero }));
          }
          mine.x += f.x * sign; mine.y += f.y * sign; mine.z += f.z * sign;
        }
      }
      for (const [id, p] of this.pulled) {
        if (id === this.held) continue;
        const f = force.get(id)!;
        p.vx += f.x * h; p.vy += f.y * h; p.vz += f.z * h;
        p.x += p.vx * h; p.y += p.vy * h; p.z = Math.max(-24, p.z + p.vz * h);
      }
    }
    for (const [id, p] of this.pulled) if (id !== this.held && Math.hypot(p.x, p.y, p.z) < 0.12 && Math.hypot(p.vx, p.vy, p.vz) < 0.8) this.pulled.delete(id);
    return this.pulled.size > 0;
  }

  // --- hands ---

  private fingers = new Map<number, { x: number; y: number }>();
  private travelled = 0; private grabbed: Bead | null = null; private turning = false; private at = 0;

  private hit(x: number, y: number, touch: boolean): string | null {
    let best: string | null = null, least = Infinity;
    const before = this.statueAt(x, y);
    for (const s of this.spots) {
      if ((s.key.includes("/") && this.trees < 0.5) || (before && before.far < s.far - 1)) continue;
      const d = Math.hypot(s.x - x, s.y - y) - s.r;
      if (d < (touch ? REACH_TOUCH_PX : REACH_PX) && d < least) [best, least] = [s.key, d];
    }
    return best;
  }
  private plots() { return [...(this.land?.isles ?? []), ...(this.show.trees ? this.land?.groves ?? [] : [])]; }
  /** The sculpture under a place on the screen, the nearest one. */
  private statueAt(x: number, y: number): { id: string; far: number } | null {
    const up = Math.min(1, this.look.tilt * 1.6), lens = new Lens(this.look, this.w, this.h, this.eye);
    if (up < 0.4) return null;
    return this.plots().map((q) => ({ id: q.id, at: lens.at(q.x, q.y, (TOP + STATUE) * up) })).filter(({ at }) => Math.abs(x - at.x) < STATUE * 0.4 * at.s && Math.abs(y - at.y) < STATUE * at.s)
      .map(({ id, at }) => ({ id, far: at.far })).sort((a, b) => a.far - b.far)[0] ?? null;
  }
  /** The plot under a place on the screen. What stands there is before the plots behind it. */
  private isleAt(x: number, y: number): string | null {
    const p = new Lens(this.look, this.w, this.h, this.eye).ground(x, y);
    return this.statueAt(x, y)?.id ?? this.plots().find((q) => Math.hypot(p.x - q.x, p.y - q.y) < q.r)?.id ?? null;
  }

  private down(e: PointerEvent): void {
    this.canvas.dataset.hand = ""; // taken hold of, not walked to: no ring round it
    this.canvas.focus({ preventScroll: true });
    this.fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (this.fingers.size === 1) {
      this.travelled = 0;
      const key = this.hit(e.offsetX, e.offsetY, e.pointerType !== "mouse");
      this.grabbed = (key && this.land?.beads.get(key)) || null;
      this.turning = this.show.mode === "3d" && !this.show.frozen && e.button === 0 && !e.shiftKey;
      this.speed = { yaw: 0, tilt: 0, x: 0, y: 0 };
      this.at = performance.now();
    } else this.letGo();
    this.wake();
  }

  private move(e: PointerEvent): void {
    const from = this.fingers.get(e.pointerId), to = { x: e.offsetX, y: e.offsetY };
    if (!from) {
      const key = this.hit(to.x, to.y, false);
      this.canvas.style.cursor = key || this.isleAt(to.x, to.y) ? "pointer" : "";
      if (key !== this.show.hover) this.heard.onHover(key);
      return;
    }
    const dx = to.x - from.x, dy = to.y - from.y, now = performance.now(), dt = Math.max(0.004, (now - this.at) / 1000);
    this.travelled += Math.hypot(dx, dy);
    if (this.travelled < CLICK_PX) return;
    if (!this.canvas.hasPointerCapture(e.pointerId)) { this.canvas.setPointerCapture(e.pointerId); this.canvas.style.cursor = "grabbing"; }
    this.at = now;
    const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
    this.fingers.set(e.pointerId, to);
    if (this.tween) { this.look = { ...this.look }; this.tween = null; }
    const lens = new Lens(this.look, this.w, this.h, this.eye);
    if (other) {
      const apart = (p: typeof to) => Math.hypot(p.x - other.x, p.y - other.y) || 1, around = (p: typeof to) => Math.atan2(p.y - other.y, p.x - other.x);
      const cx = (to.x + other.x) / 2, cy = (to.y + other.y) / 2, p = lens.ground((from.x + other.x) / 2, (from.y + other.y) / 2);
      const next = { ...this.look, k: Math.min(3.2, Math.max(this.whole * 0.5, (this.look.k * apart(to)) / apart(from))), yaw: this.look.yaw + (this.show.mode === "3d" && !this.show.frozen ? around(to) - around(from) : 0) };
      this.look = hold(p, cx, cy, next, this.w, this.h, this.eye);
      this.moved();
    } else if (this.grabbed) {
      const b = this.grabbed, was = this.pulled.get(b.id) ?? { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }, s = lens.at(b.x + was.x, b.y + was.y, TOP).s, { yaw, tilt } = this.look, flat = 1 - Math.min(1, tilt * 1.6);
      this.held = b.id;
      const across = dx / s, deep = (dy / s) * flat, x = across * Math.cos(yaw) + deep * Math.sin(yaw), y = -across * Math.sin(yaw) + deep * Math.cos(yaw), z = (-dy / s) * (1 - flat);
      this.pulled.set(b.id, { x: was.x + x, y: was.y + y, z: Math.max(-30, was.z + z), vx: 0, vy: 0, vz: 0 });
    } else if (this.turning) {
      const yaw = -dx * TURN, tilt = -dy * NOD;
      this.look = { ...this.look, yaw: this.look.yaw + yaw, tilt: Math.min(1, Math.max(LEAST_TILT, this.look.tilt + tilt)) };
      this.speed = { yaw: mix(this.speed.yaw, yaw / dt, 0.35), tilt: mix(this.speed.tilt, tilt / dt, 0.35), x: 0, y: 0 };
      this.moved();
    } else {
      const a = lens.ground(from.x, from.y), b = lens.ground(to.x, to.y), x = a.x - b.x, y = a.y - b.y;
      this.look = { ...this.look, x: this.look.x + x, y: this.look.y + y };
      this.speed = { yaw: 0, tilt: 0, x: mix(this.speed.x, x / dt, 0.35), y: mix(this.speed.y, y / dt, 0.35) };
      this.moved();
    }
    this.wake();
  }

  private up(e: PointerEvent): void {
    const was = this.fingers.delete(e.pointerId);
    if (!was) return;
    this.canvas.style.cursor = "";
    if (performance.now() - this.at > 90) this.speed = { yaw: 0, tilt: 0, x: 0, y: 0 }; // held still before letting go
    this.letGo();
    if (this.travelled < CLICK_PX && e.type === "pointerup") {
      const key = this.hit(e.offsetX, e.offsetY, e.pointerType !== "mouse") ?? this.isleAt(e.offsetX, e.offsetY);
      this.heard.onPick(key === this.show.picked && key !== null && !this.spots.some((s) => s.key === key) ? null : key);
    }
    if (this.show.mode === "3d") this.angle = { yaw: this.look.yaw, tilt: this.look.tilt };
    this.wake();
  }
  private letGo(): void {
    this.held = null;
    this.grabbed = null;
  }

  private key(e: KeyboardEvent): void {
    delete this.canvas.dataset.hand;
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (way) {
      const { yaw, tilt, k } = this.look, turn = this.show.mode === "3d" && !this.show.frozen, step = 90 / k;
      this.moved();
      this.goTo(turn ? { ...this.look, yaw: yaw + way[0] * 0.3, tilt: Math.min(1, Math.max(LEAST_TILT, tilt + way[1] * 0.12)) }
        : { ...this.look, x: this.look.x + (way[0] * Math.cos(yaw) + way[1] * Math.sin(yaw)) * step, y: this.look.y + (-way[0] * Math.sin(yaw) + way[1] * Math.cos(yaw)) * step }, 420);
    } else if (e.key === "+" || e.key === "=") this.zoom(1.35);
    else if (e.key === "-") this.zoom(1 / 1.35);
    else if (e.key === "0") this.showAll();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
