// The place the app is in. What stands where follows the page: an element says "a sculpture stands here" (stands), and
// the sculpture is put on the floor behind it. Going into a lesson, the camera walks up to its sculpture instead. Time,
// camera and what moves are here; making the sculptures is cast.ts, drawing them room.ts.

import { lessMotion } from "../ui/motion";
import { make, type Made, marble, type Part, seams, WHITE, YOU } from "./cast";
import { Dust } from "./dust";
import { loadFigure } from "./figures";
import { type Mat4, placed, through, unit, type V3 } from "./gl";
import type { Built } from "./mason";
import { type Camera, type Colours, direction, inverse, Room, type Seam, type Standing } from "./room";
import { figureOf, NOBODY, shapeFor, stance, type Wish } from "./shapes";
import { Turning, type Turns } from "./turning";

export type { Part };
/** Where on the page (in pixels) something stands: its foot is in the middle of the lower edge. */
export interface Spot { id: string; box: DOMRect }
/** From where the room is seen. */
export type View = { kind: "hall" } | { kind: "close"; id: string } | { kind: "place" } | { kind: "none" };
/** Somewhere else to be: a hill of skills, a garden of topics. Whoever lays it out says where everything is, frame by frame. */
export interface Thing { part: Part; /** Its foot. */ at: V3; size: number; yaw: number; haze: number; /** Light in its cracks, 0 to 1. */ glow: number; rise: number }
export interface Place { things: readonly Thing[]; built: { mesh: Built; model: Mat4 } | null; camera: Camera; disc: { at: V3; size: number } | null; ground: number; /** Middle and half width of all of it. */ stage: readonly [V3, number] }
export interface Look { colours: Colours; tint: readonly V3[] }
/** What the student picked: who the big one is, what topics get, and how they turn under the pointer. */
export interface Taste extends Wish { figure: string; turns: Turns }

const FOV = 0.42;
const HALL: Camera = { eye: [0, 1.7, 13.5], at: [0, 1.75, 0], fov: FOV, shift: [0, 0] };
const YOUR_Z = -4; // how far back the big one stands; the page says where the others do
const FOOT = -0.473; // where the floor is there on the screen, -1 to 1, when the hall is seen as it is
const EASE = 2.1, EASE_BOX = 9; // per second: the camera, and things following the page
const RISE_S = 1.5, FIRST_S = 2.4, SINK_S = 0.6;
const SHARP = 1.75, COARSE = 0.6, SLOW_MS = 25, LOOKS_AT = 24; // pixels to a pixel of the page: at most, at least, and when it is given up

interface Statue { part: Part; /** One of shapes.ts. */ shape: string; /** It goes, and comes back as something else. */ leaving: boolean; /** What the room knows it by. */ key: string; made: Made | null; x: number; z: number; /** How high what it stands on is. */ y: number; size: number; yaw: number; turning: Turning; to: { x: number; z: number; size: number } | null; rise: number; ghost: number; seams: Seam[]; asked: boolean; over: boolean }

export class Scene {
  private readonly room: Room;
  private readonly statues = new Map<string, Statue>();
  private view: View = { kind: "hall" };
  private camera: Camera = HALL; private wanted: Camera = HALL; private hall: Camera = HALL;
  private sun: { at: V3; size: number } = { at: unit([0.27, 0.1, -1]), size: 0.155 }; private sunTo = this.sun;
  private spots: () => Spot[] = () => [];
  private pointer = { x: 0, y: 0 }; private follow = { x: 0, y: 0 };
  private look: Look | null = null; private taste: Taste = { figure: "philosopher", shapes: "forms", own: {}, turns: "little" };
  private ratio: number; private w = 1; private h = 1;
  private frame = 0; private last = 0; private quietSince = 0; private slow = 0; private seen = 0;
  private making: Promise<void> = Promise.resolve();
  private readonly dust = new Dust();
  private count = 0;
  private shaken = 0;
  /** Set while the app opens: the big one comes out of the raw block. */
  private debut = false;
  onStrike: (hard: number) => void = () => undefined;
  /** While the camera is somewhere else, whoever lays that out draws the next picture. */
  nudge: () => void = () => undefined;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.room = new Room(canvas);
    this.ratio = Math.min(SHARP, window.devicePixelRatio || 1);
    window.addEventListener("resize", this.wake);
    window.addEventListener("scroll", this.wake, { capture: true, passive: true });
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    document.addEventListener("visibilitychange", this.wake);
  }
  destroy(): void {
    cancelAnimationFrame(this.frame);
    window.removeEventListener("resize", this.wake);
    window.removeEventListener("scroll", this.wake, { capture: true });
    window.removeEventListener("pointermove", this.onPointer);
    document.removeEventListener("visibilitychange", this.wake);
  }

  // --- what the app says ---

  dress(look: Look): void { this.look = look; this.wake(); }
  /** What was something else sinks into the floor, and comes up as what it is now. */
  suit(taste: Taste): void {
    this.taste = taste;
    for (const s of this.statues.values()) {
      const shape = this.shapeOf(s.part);
      if (shape === s.shape) continue;
      s.shape = shape; s.leaving = true;
      if (figureOf(shape)) loadFigure(shape, "topic").catch(() => undefined); // on its way while the other one goes
    }
    this.wake();
  }
  private shapeOf(p: Part): string { return p.id === YOU ? this.taste.figure : shapeFor(p, this.taste); }
  private static yawOf(id: string, shape: string): number { return id === YOU || figureOf(shape) ? stance(shape).yaw : 0.35; }
  private anew(s: Statue): void {
    this.room.drop(s.key);
    Object.assign(s, { key: `${s.part.id}#${++this.count}`, made: null, asked: false, leaving: false, rise: 0, yaw: Scene.yawOf(s.part.id, s.shape), seams: seams(s.part, s.shape), turning: new Turning() });
  }
  /** Who there is. One that is new is made when it is needed. */
  cast(parts: readonly Part[], opening = false): void {
    const ids = new Set(parts.map((p) => p.id));
    this.know(parts, opening);
    for (const [id, s] of this.statues) if (!ids.has(id)) { this.statues.delete(id); this.room.drop(s.key); }
    this.wake();
  }
  private know(parts: readonly Part[], opening = false): void {
    for (const p of parts) {
      const s = this.statues.get(p.id);
      if (!s) {
        const shape = this.shapeOf(p);
        this.statues.set(p.id, { part: p, shape, leaving: false, key: `${p.id}#${++this.count}`, made: null, x: 0, y: 0, z: p.id === YOU ? YOUR_Z : 1.6, size: 1, yaw: Scene.yawOf(p.id, shape), turning: new Turning(), to: null, rise: 0, ghost: 0, seams: seams(p, shape), asked: false, over: false });
        if (p.id === YOU) this.debut = opening;
        continue;
      }
      const was = s.part;
      s.part = p;
      s.seams = seams(p, s.shape);
      if (was.share !== p.share && s.made) this.strike(p.id, p.share, 0);
    }
  }
  /** One of them, as it is now. */
  meet(part: Omit<Part, "color"> & { color?: number | null }): void {
    const s = this.statues.get(part.id), p: Part = { ...part, color: part.color ?? s?.part.color ?? null };
    this.know([p]);
    this.wake();
  }
  known(id: string): Part | undefined { return this.statues.get(id)?.part; }
  /** The same one goes by another name: what was being made has become a lesson. */
  become(from: string, to: string): void {
    const s = this.statues.get(from);
    if (!s) return;
    this.statues.delete(from);
    const old = this.statues.get(to);
    if (old) this.room.drop(old.key);
    s.part = { ...s.part, id: to };
    this.statues.set(to, s);
  }
  /** How to find out what stands where on the page. */
  stands(read: () => Spot[]): void { this.spots = read; this.wake(); }
  go(view: View): void {
    if (this.view.kind === "place" && view.kind !== "place") for (const [id, s] of this.statues) if (id !== YOU) Object.assign(s, { x: 0, y: 0, z: 1.6, rise: 0, ghost: 0 }); // they come up again where they stand
    this.view = view; this.quietSince = performance.now(); this.wake();
  }
  over(id: string | null): void { for (const [key, s] of this.statues) s.over = key === id; this.wake(); }
  grab(id: string): void { this.statues.get(id)?.turning.grab(); this.wake(); }
  drag(id: string, pixels: number, dt: number): void { this.statues.get(id)?.turning.drag(pixels, dt); this.wake(); }
  letGo(id: string): void { this.statues.get(id)?.turning.letGo(); this.wake(); }
  promise(id: string, much: number): void { this.statues.get(id)?.made?.carving.promise(much); this.wake(); }
  /** Something got clear: stone comes off, at least `more` pieces. */
  strike(id: string, share: number, more = 2, tidy = false): void {
    const s = this.statues.get(id);
    if (!s?.made) { if (s) s.part = { ...s.part, share }; return; }
    if (lessMotion()) { if (share) s.made.carving.set(share); this.wake(); return; }
    const from = s.made.carving.strike(share, more, tidy);
    if (from.length) { this.puff(s, from); this.shaken = 1; this.onStrike(from.length); }
    this.wake();
  }

  // --- time ---

  readonly wake = (): void => { this.quietSince = performance.now(); if (!this.frame) this.frame = requestAnimationFrame(this.step); };
  private readonly onPointer = (e: PointerEvent): void => { this.pointer = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 }; if (this.view.kind !== "none" && this.view.kind !== "place") this.wake(); };

  private readonly step = (now: number): void => {
    this.frame = 0;
    if (this.view.kind === "place") { this.last = 0; this.nudge(); return; }
    if (this.view.kind === "none") this.canvas.style.opacity = "0";
    if (document.hidden || !this.look || this.view.kind === "none") { this.last = 0; return; }
    const calm = lessMotion(), passed = this.last ? now - this.last : 16, dt = calm ? 9 : Math.min(0.05, passed / 1000);
    this.pace(passed, calm);
    this.last = now;
    const spots = new Map(this.spots().map((s) => [s.id, s.box])), empty = this.view.kind === "close" && !spots.has(this.view.id);
    this.canvas.style.opacity = empty ? "0" : ""; // there is no place for it on this screen: only the page's own colour
    if (empty) { this.last = 0; return; }
    this.fit();
    const moving = this.move(dt, calm, spots);
    this.paint(now / 1000);
    if (moving || now - this.quietSince < (calm ? 0 : 6000)) this.frame = requestAnimationFrame(this.step); else this.last = 0;
  };

  /** Fewer pixels rather than fewer pictures a second. */
  private pace(passed: number, calm: boolean): void {
    if (calm || passed > 400) return;
    this.slow += (passed - this.slow) * 0.12;
    if (++this.seen > LOOKS_AT && this.slow > SLOW_MS && this.ratio > COARSE) { this.ratio = Math.max(COARSE, this.ratio * 0.82); this.seen = 0; }
  }
  private fit(): void {
    this.w = innerWidth; this.h = innerHeight;
    const w = Math.round(this.w * this.ratio), h = Math.round(this.h * this.ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.room.resize(w, h);
  }

  private move(dt: number, calm: boolean, spots: ReadonlyMap<string, DOMRect>): boolean {
    let moving = false;
    const near = (k: number) => (calm ? 1 : 1 - Math.exp(-dt * k)), hall = this.view.kind === "hall";
    this.follow = { x: this.follow.x + (this.pointer.x - this.follow.x) * near(2.5), y: this.follow.y + (this.pointer.y - this.follow.y) * near(2.5) };
    if (Math.abs(this.follow.x - this.pointer.x) + Math.abs(this.follow.y - this.pointer.y) > 0.004) moving = true;

    if (hall) { // the page says where they stand; the floor under that point is where they are
      const mine = spots.get(YOU);
      if (mine) this.hall = { ...HALL, shift: [0, 1 - (mine.bottom / this.h) * 2 - FOOT] }; // the big one stands at the foot of its box
      const back = inverse(Room.view(this.hall, this.w / this.h));
      for (const [id, s] of this.statues) {
        const box = spots.get(id), mine = id === YOU;
        s.to = box ? this.onFloor(box, back, mine ? stance(s.shape) : null) : null;
        if (s.to && (s.rise === 0 || calm)) { s.x = s.to.x; s.z = s.to.z; s.size = s.to.size; }
        if (s.to) { s.x += (s.to.x - s.x) * near(EASE_BOX * 3); s.z += (s.to.z - s.z) * near(EASE_BOX); s.size += (s.to.size - s.size) * near(EASE_BOX); }
      }
    } else for (const [id, s] of this.statues) if (s.rise === 0 && spots.has(id)) s.size = 0.6;

    this.wanted = this.aim(spots);
    const c = this.camera, t = this.wanted, k = near(EASE), mix = (a: V3, b: V3): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    if (Math.hypot(c.eye[0] - t.eye[0], c.eye[1] - t.eye[1], c.eye[2] - t.eye[2]) + Math.abs(c.shift[0] - t.shift[0]) + Math.abs(c.shift[1] - t.shift[1]) > 0.003) moving = true;
    this.camera = { eye: mix(c.eye, t.eye), at: mix(c.at, t.at), fov: FOV, shift: [c.shift[0] + (t.shift[0] - c.shift[0]) * k, c.shift[1] + (t.shift[1] - c.shift[1]) * k] };
    this.sun = { at: unit(mix(this.sun.at, this.sunTo.at)), size: this.sun.size + (this.sunTo.size - this.sun.size) * k };

    const subject = this.view.kind === "close" ? this.view.id : null;
    for (const [id, s] of this.statues) {
      if (s.leaving) { s.rise = calm ? 0 : Math.max(0, s.rise - dt / SINK_S); moving = true; if (s.rise > 0 && s.made) continue; this.anew(s); }
      const here = (hall ? s.to !== null : id === subject) && s.shape !== NOBODY;
      if (here && !s.asked) { s.asked = true; this.build(s); }
      const ghost = hall ? 0 : id === subject ? 0 : 1;
      if (Math.abs(s.ghost - ghost) > 0.004) { s.ghost += (ghost - s.ghost) * near(ghost ? 3.4 : 2.2); moving = true; } else s.ghost = ghost;
      if (!s.made) { moving ||= here; continue; }
      if (s.rise < 1) { s.rise = Math.min(1, s.rise + (calm ? 1 : dt / (id === YOU && this.debut ? FIRST_S : RISE_S))); moving = true; }
      if (s.turning.step(calm ? 0.016 : dt, s.over, this.taste.turns, calm)) moving = true;
      if (s.made.carving.step(calm ? 0.05 : dt)) moving = true;
    }
    this.shaken = Math.max(0, this.shaken - dt * 2.6);
    if (calm) this.dust.clear();
    return this.dust.step(dt) || moving;
  }

  /** The place on the floor behind the foot of a box, and the size that fills it. The big one, a part of which is in the floor, stands where it stands, only as high as its box. */
  private onFloor(box: DOMRect, back: Float32Array, you: { sink: number; fills: number } | null): { x: number; z: number; size: number } {
    const [ex, ey, ez] = HALL.eye, mine = you !== null, ray = (x: number, y: number) => direction(HALL.eye, through(back, [(x / this.w) * 2 - 1, 1 - (y / this.h) * 2, 1])), mid = box.left + box.width / 2;
    const head = ray(mid, box.top), foot = ray(mid, box.bottom), far = mine ? (YOUR_Z - ez) / head[2] : ey / Math.max(0.02, -foot[1]), z = mine ? YOUR_Z : ez + foot[2] * far, t = (z - ez) / head[2], tall = ey + head[1] * t;
    return { x: ex + (mine ? head[0] * t : foot[0] * far), z, size: Math.max(0.05, (tall / 2 / (1 - (you?.sink ?? 0))) * (you?.fills ?? 1)) };
  }

  /** The hall as it is; or so close to one of them that it fills its place on the page. */
  private aim(spots: ReadonlyMap<string, DOMRect>): Camera {
    const [px, py] = [this.follow.x, this.follow.y], tan = Math.tan(FOV / 2), you = this.statues.get(YOU);
    if (this.view.kind === "close") {
      const s = this.statues.get(this.view.id), box = spots.get(this.view.id);
      if (!s || !box) return this.wanted;
      const d = (2 * s.size * this.h) / (2 * tan * Math.max(40, box.height)), up = s.size * 1.25, mid: V3 = [s.x, s.size, s.z];
      const cx = ((box.left + box.width / 2) / this.w) * 2 - 1, foot = 1 - (box.bottom / this.h) * 2, down = up / (tan * d);
      const eye: V3 = [s.x + px * 0.1, up - py * 0.05, s.z + d];
      this.sunTo = { at: direction(eye, [s.x + s.size * 0.24, s.size * 1.2, s.z]), size: Math.atan((s.size * 0.84) / d) };
      return { eye, at: [mid[0], up, mid[2]], fov: FOV, shift: [cx, foot + down] };
    }
    if (you && you.to) this.sunTo = { at: direction(HALL.eye, [you.x + you.size * 0.17, you.size * 0.98, YOUR_Z]), size: Math.atan((you.size * 0.9) / (HALL.eye[2] - YOUR_Z)) };
    return { ...this.hall, eye: [px * 0.22, HALL.eye[1] - py * 0.07, HALL.eye[2]] };
  }

  /** One after the other, so that the page stays smooth. */
  private build(s: Statue): void {
    const { key } = s;
    this.making = this.making.then(async () => {
      if (s.key !== key) return; // it has become something else since
      try {
        const made = await make(this.room, key, s.part, s.shape), shows = s.part.id === YOU && this.debut && !lessMotion();
        if (s.key !== key) { this.room.drop(key); return; }
        made.carving.set(shows ? 0 : s.part.share);
        s.made = made;
        if (shows) { setTimeout(() => { made.carving.promise(1); this.wake(); }, FIRST_S * 420); setTimeout(() => { this.debut = false; made.carving.promise(0); if (s.key === key) this.strike(YOU, s.part.share, 6, true); }, FIRST_S * 1000 + 250); }
      } catch (e) { console.error(e); } // this one stays away; the page works without it
      this.wake();
      await new Promise((done) => setTimeout(done, 30));
    });
  }

  private puff(s: Statue, from: readonly V3[]): void {
    const yaw = s.yaw + s.turning.turn, c = Math.cos(yaw), sn = Math.sin(yaw), y = this.sunk(s);
    this.dust.puff(from.map((p): V3 => [s.x + (p[0] * c + p[2] * sn) * s.size, y + (p[1] + 1) * s.size, s.z + (p[2] * c - p[0] * sn) * s.size]), s.size);
  }

  private sunk(s: Statue): number {
    const up = 1 - (1 - s.rise) ** 3;
    return s.y + (s.part.id === YOU ? -2 * s.size * stance(s.shape).sink : 0) - (1 - up) * 2 * s.size;
  }

  /** One picture of a place. True as long as something in it still moves by itself. */
  perform(place: Place, dt: number): boolean {
    if (!this.look || document.hidden) return false;
    const calm = lessMotion(), standing: Standing[] = [];
    let moving = false;
    this.know(place.things.map((t) => t.part));
    this.canvas.style.opacity = "";
    this.pace(dt * 1000, calm);
    this.fit();
    for (const t of place.things) {
      const s = this.statues.get(t.part.id)!;
      if (s.leaving) this.anew(s);
      if (!s.asked) { s.asked = true; this.build(s); }
      Object.assign(s, { x: t.at[0], y: t.at[1], z: t.at[2], size: t.size, yaw: t.yaw });
      if (!s.made) continue;
      if (s.rise < 1) { s.rise = Math.min(1, s.rise + (calm ? 1 : dt / RISE_S)); moving = true; }
      s.made.carving.promise(t.glow);
      if (s.made.carving.step(calm ? 1 : dt)) moving = true;
      if (Math.min(s.rise, t.rise) <= 0) continue;
      const up = 1 - (1 - Math.min(s.rise, t.rise)) ** 3, y = t.at[1] - (1 - up) * 2 * t.size;
      standing.push({ figure: s.key, block: s.key, carving: s.made.carving, model: placed([t.at[0], y + t.size, t.at[2]], t.size, t.yaw), size: t.size, seams: s.seams, ghost: t.haze, foot: [t.at[0], t.at[2], t.size * 0.75, t.at[1] - place.ground < 0.02 ? 0.6 * up : 0], polished: false, hewn: true, tint: marble(s.part.color) });
    }
    if (calm) this.dust.clear();
    const specks = this.dust.step(dt), { eye } = place.camera, to = place.disc ? direction(eye, place.disc.at) : this.sun.at;
    this.room.draw({ camera: place.camera, standing, toSun: to, sunSize: 0.001, ground: place.ground, shine: this.look.colours.night ? 0.6 : 0.3, dust: this.dust.data, specks: this.dust.fill(0, eye, false), stage: place.stage, built: place.built, disc: place.disc }, this.look.colours);
    return moving || specks;
  }

  private paint(time: number): void {
    const standing: Standing[] = [], shiver = this.shaken ** 2 * 0.012;
    for (const [id, s] of this.statues) {
      if (!s.made || s.ghost > 0.985 || (this.view.kind === "hall" && !s.to)) continue;
      const mine = id === YOU, y = this.sunk(s), yaw = s.yaw + s.turning.turn + (mine ? this.follow.x * 0.1 : this.view.kind === "close" ? this.follow.x * 0.22 : 0);
      standing.push({ figure: s.key, block: s.key, carving: s.made.carving, model: placed([s.x, y + s.size, s.z], s.size, yaw), size: s.size, seams: s.seams, ghost: s.ghost, foot: [s.x, s.z, s.size * 0.75, 0.6 * s.rise * (1 - s.ghost)], polished: false, hewn: !mine, tint: mine ? WHITE : marble(s.part.color) });
    }
    const c = this.camera, camera: Camera = shiver ? { ...c, shift: [c.shift[0] + Math.sin(time * 71) * shiver, c.shift[1] + Math.cos(time * 83) * shiver] } : c, close = this.view.kind === "close" ? this.statues.get(this.view.id) : null;
    this.room.draw({ camera, standing, toSun: this.sun.at, sunSize: this.sun.size, ground: 0, shine: this.look!.colours.night ? 0.75 : 0.32, dust: this.dust.data, specks: this.dust.fill(time, camera.eye, !lessMotion()), stage: close ? [[close.x, close.size, close.z], close.size * 3.2] : [[0, 1.5, -1], 7.5] }, this.look!.colours);
  }
}
