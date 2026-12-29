// The place the app is in. What stands where follows the page: an element says "a sculpture stands here" (stands), and
// the sculpture is put on the floor behind it. Going into a lesson, the camera walks up to its sculpture instead. Time,
// camera and what moves are here; making the sculptures is cast.ts, drawing them room.ts.

import { lessMotion } from "../ui/motion";
import { make, type Made, makeYou, marble, type Part, seams, WHITE, YOU, YOUR_SINK } from "./cast";
import { placed, through, unit, type V3 } from "./gl";
import { type Camera, type Colours, direction, inverse, Room, type Seam, type Standing } from "./room";

/** Where on the page (in pixels) something stands: its foot is in the middle of the lower edge. */
export interface Spot { id: string; box: DOMRect }
/** From where the room is seen. */
export type View = { kind: "hall" } | { kind: "close"; id: string } | { kind: "none" };
export interface Look { colours: Colours; tint: readonly V3[] }

const FOV = 0.42;
const HALL: Camera = { eye: [0, 1.7, 13.5], at: [0, 1.75, 0], fov: FOV, shift: [0, 0] };
const YOUR_Z = -4; // how far back the bust stands; the page says where the others do
const EASE = 2.1, EASE_BOX = 9; // per second: the camera, and things following the page
const RISE_S = 1.5, FIRST_S = 2.4;
const SHARP = 1.75, COARSE = 0.6, SLOW_MS = 25, LOOKS_AT = 24; // pixels to a pixel of the page: at most, at least, and when it is given up
const SPECKS = 46, DUST_MAX = 420;

interface Statue { part: Part; /** What the room knows it by. */ key: string; made: Made | null; x: number; z: number; y: number; size: number; yaw: number; turn: number; to: { x: number; z: number; size: number } | null; rise: number; ghost: number; seams: Seam[]; asked: boolean; over: boolean }
interface Speck { at: [number, number, number]; v: [number, number, number]; age: number; life: number; size: number; chip: boolean }

export class Scene {
  private readonly room: Room;
  private readonly statues = new Map<string, Statue>();
  private view: View = { kind: "hall" };
  private camera: Camera = HALL; private wanted: Camera = HALL;
  private sun: { at: V3; size: number } = { at: unit([0.27, 0.1, -1]), size: 0.155 }; private sunTo = this.sun;
  private spots: () => Spot[] = () => [];
  private pointer = { x: 0, y: 0 }; private follow = { x: 0, y: 0 };
  private look: Look | null = null;
  private ratio: number; private w = 1; private h = 1;
  private frame = 0; private last = 0; private quietSince = 0; private slow = 0; private seen = 0;
  private making: Promise<void> = Promise.resolve();
  private specks: Speck[] = []; private readonly dust = new Float32Array(DUST_MAX * 6);
  private dim = 0; private count = 0;
  private shaken = 0;
  /** Set while the app opens: the bust comes out of the raw block. */
  private debut = false;
  onStrike: (hard: number) => void = () => undefined;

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
  /** Who there is. One that is new is made when it is needed. */
  cast(parts: readonly Part[], opening = false): void {
    const ids = new Set(parts.map((p) => p.id));
    for (const p of parts) {
      const s = this.statues.get(p.id);
      if (!s) { this.statues.set(p.id, { part: p, key: `${p.id}#${++this.count}`, made: null, x: 0, y: 0, z: p.id === YOU ? YOUR_Z : 1.6, size: 1, yaw: p.id === YOU ? -0.35 : 0.35, turn: 0, to: null, rise: 0, ghost: 0, seams: seams(p), asked: false, over: false }); if (p.id === YOU) this.debut = opening; continue; }
      const was = s.part;
      s.part = p;
      s.seams = seams(p);
      if (was.share !== p.share && s.made) this.strike(p.id, p.share, 0);
    }
    for (const [id, s] of this.statues) if (!ids.has(id)) { this.statues.delete(id); this.room.drop(s.key); }
    this.wake();
  }
  /** One of them, as it is now. */
  meet(part: Omit<Part, "color"> & { color?: number | null }): void {
    const s = this.statues.get(part.id), p: Part = { ...part, color: part.color ?? s?.part.color ?? null };
    this.cast([...[...this.statues.values()].map((x) => x.part).filter((x) => x.id !== p.id), p]);
  }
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
  go(view: View): void { this.view = view; this.quietSince = performance.now(); this.wake(); }
  over(id: string | null): void { for (const [key, s] of this.statues) s.over = key === id; this.wake(); }
  behind(much: number): void { this.dim = much; this.wake(); }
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
  private readonly onPointer = (e: PointerEvent): void => { this.pointer = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 }; if (this.view.kind !== "none") this.wake(); };

  private readonly step = (now: number): void => {
    this.frame = 0;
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
      const back = inverse(Room.view(HALL, this.w / this.h));
      for (const [id, s] of this.statues) {
        const box = spots.get(id), mine = id === YOU;
        s.to = box ? this.onFloor(box, back, mine) : null;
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
      const here = hall ? s.to !== null : id === subject;
      if (here && !s.asked) { s.asked = true; this.build(s); }
      const ghost = hall ? 0 : id === subject ? 0 : 1;
      if (Math.abs(s.ghost - ghost) > 0.004) { s.ghost += (ghost - s.ghost) * near(ghost ? 3.4 : 2.2); moving = true; } else s.ghost = ghost;
      if (!s.made) { moving ||= here; continue; }
      if (s.rise < 1) { s.rise = Math.min(1, s.rise + (calm ? 1 : dt / (id === YOU && this.debut ? FIRST_S : RISE_S))); moving = true; }
      s.turn += ((s.over ? 0.75 : 0) - s.turn) * near(3);
      if (Math.abs(s.turn - (s.over ? 0.75 : 0)) > 0.004) moving = true;
      if (s.made.carving.step(calm ? 0.05 : dt)) moving = true;
    }
    this.shaken = Math.max(0, this.shaken - dt * 2.6);
    return this.drift(dt, calm) || moving;
  }

  /** The place on the floor behind the foot of a box, and the size that fills it. The bust stands where it stands, only as high as its box. */
  private onFloor(box: DOMRect, back: Float32Array, mine: boolean): { x: number; z: number; size: number } {
    const [ex, ey, ez] = HALL.eye, ray = (x: number, y: number) => direction(HALL.eye, through(back, [(x / this.w) * 2 - 1, 1 - (y / this.h) * 2, 1])), mid = box.left + box.width / 2;
    const head = ray(mid, box.top), foot = ray(mid, box.bottom), far = mine ? (YOUR_Z - ez) / head[2] : ey / Math.max(0.02, -foot[1]), z = mine ? YOUR_Z : ez + foot[2] * far, t = (z - ez) / head[2], tall = ey + head[1] * t;
    return { x: ex + (mine ? head[0] * t : foot[0] * far), z, size: Math.max(0.05, tall / 2 / (mine ? 1 - YOUR_SINK : 1)) };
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
    return { ...HALL, eye: [px * 0.22, HALL.eye[1] - py * 0.07, HALL.eye[2]] };
  }

  /** One after the other, so that the page stays smooth. */
  private build(s: Statue): void {
    this.making = this.making.then(async () => {
      try {
        const made = s.part.id === YOU ? await makeYou(this.room, s.key) : await make(this.room, s.key, s.part), shows = s.part.id === YOU && this.debut && !lessMotion();
        made.carving.set(shows ? 0 : s.part.share);
        s.made = made;
        if (shows) { setTimeout(() => { made.carving.promise(1); this.wake(); }, FIRST_S * 420); setTimeout(() => { made.carving.promise(0); this.strike(YOU, s.part.share, 6, true); }, FIRST_S * 1000 + 250); }
      } catch (e) { console.error(e); } // this one stays away; the page works without it
      this.wake();
      await new Promise((done) => setTimeout(done, 30));
    });
  }

  // --- dust ---

  private puff(s: Statue, from: readonly V3[]): void {
    const c = Math.cos(s.yaw + s.turn), sn = Math.sin(s.yaw + s.turn), sink = this.sunk(s);
    for (const p of from) for (let i = 0; i < 26 && this.specks.length < DUST_MAX - SPECKS; i++) {
      const r = () => Math.random() - 0.5, chip = i % 3 === 0, at: Speck["at"] = [s.x + (p[0] * c + p[2] * sn) * s.size + r() * 0.2 * s.size, sink + (p[1] + 1) * s.size + r() * 0.2 * s.size, s.z + (p[2] * c - p[0] * sn) * s.size + 0.3 * s.size];
      this.specks.push({ at, v: [r() * 1.6 * s.size, (0.3 + Math.random()) * 0.9 * s.size, (0.4 + Math.random()) * s.size], age: 0, life: chip ? 1.1 + Math.random() * 0.6 : 1.2 + Math.random() * 1.6, size: s.size * (chip ? 0.02 + Math.random() * 0.03 : 0.12 + Math.random() * 0.22), chip });
    }
  }
  private drift(dt: number, calm: boolean): boolean {
    if (calm) { this.specks = []; return false; }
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
  private specksNow(time: number): number {
    let n = 0;
    const put = (at: readonly number[], size: number, clear: number, chip: number) => { if (n < DUST_MAX) this.dust.set([...at, size, clear, chip], n++ * 6); };
    for (const p of this.specks) { const t = p.age / p.life; put(p.at, p.size * (p.chip ? 1 : 1 + t * 2.2) * 2.4, (p.chip ? Math.min(1, (1 - t) * 4) : 0.22 * (1 - t) * Math.min(1, t * 10)), p.chip ? 1 : 0); }
    if (!lessMotion()) for (let i = 0; i < SPECKS; i++) { // what floats in the light
      const r = (k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); }, [ex, , ez] = this.camera.eye;
      put([ex + (r(1) - 0.5) * 9 + Math.sin(time * 0.12 + i) * 0.5, 0.2 + ((r(2) * 4 + time * 0.03 * (0.4 + r(3))) % 4), ez - 5 - r(4) * 7], 0.02 + r(5) * 0.025, 0.3 + 0.3 * Math.sin(time * 0.6 + i * 2.1), 0);
    }
    return n;
  }

  private sunk(s: Statue): number {
    const up = 1 - (1 - s.rise) ** 3;
    return (s.part.id === YOU ? -2 * s.size * YOUR_SINK : 0) - (1 - up) * 2 * s.size;
  }

  private paint(time: number): void {
    const standing: Standing[] = [], shiver = this.shaken ** 2 * 0.012;
    for (const [id, s] of this.statues) {
      if (!s.made || s.ghost > 0.985 || (this.view.kind === "hall" && !s.to)) continue;
      const mine = id === YOU, y = this.sunk(s), yaw = s.yaw + s.turn + (mine ? this.follow.x * 0.1 : this.view.kind === "close" ? this.follow.x * 0.22 : 0);
      standing.push({ figure: s.key, block: s.key, carving: s.made.carving, model: placed([s.x, y + s.size, s.z], s.size, yaw), size: s.size, seams: s.seams, ghost: s.ghost, foot: [s.x, s.z, s.size * 0.75, 0.6 * s.rise * (1 - s.ghost)], polished: false, hewn: !mine, tint: mine ? WHITE : marble(s.part.color) });
    }
    const c = this.camera, camera: Camera = shiver ? { ...c, shift: [c.shift[0] + Math.sin(time * 71) * shiver, c.shift[1] + Math.cos(time * 83) * shiver] } : c, close = this.view.kind === "close" ? this.statues.get(this.view.id) : null;
    this.room.draw({ camera, standing, toSun: this.sun.at, sunSize: this.sun.size, ground: 0, shine: this.look!.colours.night ? 0.75 : 0.32, dim: this.dim, dust: this.dust, specks: this.specksNow(time), stage: close ? [[close.x, close.size, close.z], close.size * 3.2] : [[0, 1.5, -1], 7.5] }, this.look!.colours);
  }
}
