// The tree as a thing that stands there: the camera, taking hold of it, and one frame of it. What stands where is in
// grove.ts, the stones are in sculpt/stones.ts, and the names over it are buttons that Stand.tsx keeps in place.

import type { SkillTreeData, TreeSkill } from "../api";
import { frameTook } from "../sculpt/marble";
import { stoneOf } from "../sculpt/paint";
import { lessMotion } from "../ui/motion";
import { fitted, LEVEL, seen, SOLID, type Grove, type Limb, type Seen, type Spot, type View } from "./grove";
import { Stones, type Want } from "../sculpt/stones";

const TILT = 0.24, LOWEST = 0.03, HIGHEST = 0.72; // above the horizon
const PX_PER_RAD = 210, FASTEST = 7, WINDS_DOWN = 2.1;
const EASY = 4.6; // how quickly the camera gets where it is going, per second
const DRIFT = 0.055, DRIFTS_S = 45; // it turns by itself, slowly, until you touch it
const NEAREST = 3.4, FURTHEST = 0.55; // of the zoom that shows all of it
const TAP_PX = 5;
const RISE_S = 0.9, ROW_S = 0.15; // how it comes up, row after row
const SUN = 250;
const PIECES = 60; // of a ring
const FINE = 2; // pixels of a stone's picture to one of the screen: they are small, and their edges matter
const LEAST = 0.05; // even a new skill has a first cut

export interface Name { id: string; x: number; y: number; far: number; /** 0 to 1 */ here: number }
export interface Showing { picked: string | null; asking: string | null; hover: string | null }
interface Colours { ink: string; faint: string; wood: string; signal: string; page: string; edge: string; desk: string; partly: string; shadow: string }

const has = (s: TreeSkill | undefined) => s?.tier === "growing" || s?.tier === "solid";
const shareOf = (s: TreeSkill) => (s.tier === "solid" ? 1 : s.tier === "new" ? LEAST : Math.max(0.16, Math.min(0.9, s.score / 100)));

export class TreeScene {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly stones = new Stones();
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
  private born = 0; // seconds since it began to come up
  private sun = 0;
  private push = 0;
  private drifts = DRIFTS_S;
  private frame = 0;
  private last = 0;
  private colours!: Colours;
  private held = new Map<number, { x: number; y: number; t: number }>();
  private gone = 0; // pixels moved since the press
  private spread = 0; // between two fingers
  private readonly watch: ResizeObserver;
  private readonly theme: MutationObserver;

  /** `box` holds the picture and the names over it: it can be taken hold of anywhere. */
  constructor(private readonly box: HTMLElement, private readonly canvas: HTMLCanvasElement, private readonly hear: { /** `k`: pixels per unit. */ onNames: (names: Name[], k: number) => void; onPick: (id: string | null) => void }) {
    this.ctx = canvas.getContext("2d")!;
    this.dress();
    this.watch = new ResizeObserver(([e]) => {
      const first = !this.w;
      this.w = e.contentRect.width;
      this.h = e.contentRect.height;
      this.fit(first);
      this.draw();
      this.wake();
    });
    this.watch.observe(canvas);
    this.theme = new MutationObserver(() => { this.dress(); this.wake(); });
    this.theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-black", "data-tone", "data-contrast", "data-stone", "style"] });
    box.addEventListener("pointerdown", this.down);
    box.addEventListener("pointermove", this.move);
    box.addEventListener("pointerup", this.up);
    box.addEventListener("pointercancel", this.up);
    box.addEventListener("click", this.click, true);
    box.addEventListener("wheel", this.wheel, { passive: false });
    canvas.addEventListener("keydown", this.key);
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
    this.canvas.removeEventListener("keydown", this.key);
    this.frame = -1;
  }

  setTree(tree: SkillTreeData, grove: Grove): void {
    const first = this.tree === null, still = first || lessMotion(), before = this.by;
    this.tree = tree;
    this.grove = grove;
    this.by = new Map(tree.skills.map((s) => [s.id, s]));
    for (const s of tree.skills) {
      const spot = grove.spots.get(s.id)!, had = tree.skills.filter((x) => has(x)).length / tree.skills.length;
      this.stones.shape(s.id, spot.goal ? tree.title : s.name, spot.goal, spot.goal ? Math.max(LEAST, had) : shareOf(s), still);
      if (!still && has(s) && !has(before.get(s.id))) this.stones.spin(s.id); // earned just now
    }
    this.stones.keepOnly(new Set(this.by.keys()));
    if (first) {
      const next = tree.next_id && grove.spots.get(tree.next_id);
      if (next && Math.hypot(next.x, next.y) > 1) this.view.yaw = this.to.yaw = next.angle + 0.35;
      if (lessMotion()) this.born = 99;
    }
    this.fit(first);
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
    const all = fitted(this.grove!, this.w, this.h);
    this.to.k = Math.max(this.to.k, Math.min(1.1, all.k * 1.35));
    this.to.z = s.z - 10;
    this.wake();
  }

  zoom(by: number): void {
    this.to.k = Math.min(this.all * NEAREST, Math.max(this.all * FURTHEST, this.to.k * by));
    this.keepIn();
    this.wake();
  }

  showAll(): void {
    this.fit(false);
    this.to.tilt = TILT;
    this.wake();
  }

  private fit(still: boolean): void {
    if (!this.grove || !this.w) return;
    const all = fitted(this.grove, this.w, this.h);
    this.all = all.k;
    if (this.show.picked && !still) return;
    Object.assign(this.to, all);
    if (still) Object.assign(this.view, all);
  }

  /** The tree can't be pushed off the screen. */
  private keepIn(): void {
    const { ground, top } = this.grove!, half = this.h / 2 / this.to.k;
    this.to.z = Math.min(Math.max(top, ground + half) - half * 0.3, Math.max(Math.min(ground, top - half) + half * 0.3, this.to.z));
  }

  // --- taking hold of it ---

  private readonly down = (e: PointerEvent) => {
    if (e.button || (e.target as Element).closest(".map-tools")) return;
    this.held.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
    this.gone = 0;
    this.push = 0;
    this.drifts = 0;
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
    if (this.gone < TAP_PX && e.target === this.canvas) { this.push = 0; this.hear.onPick(this.under(e.offsetX, e.offsetY)); }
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
    const turn = { ArrowLeft: 0.35, ArrowRight: -0.35 }[e.key], go = { ArrowUp: LEVEL / 2, ArrowDown: -LEVEL / 2 }[e.key];
    if (turn) this.to.yaw += turn; else if (go) { this.to.z += go; this.keepIn(); } else if (e.key === "+" || e.key === "=") this.zoom(1.3); else if (e.key === "-") this.zoom(1 / 1.3); else return;
    e.preventDefault();
    this.drifts = 0;
    this.wake();
  };

  /** The stone at a place on the screen, the nearest first. */
  under(x: number, y: number): string | null {
    if (!this.grove) return null;
    const hits = [...this.grove.spots.values()].map((s) => ({ s, at: seen(s, this.view, this.w, this.h) })).filter(({ s, at }) => Math.hypot((x - at.x) * 1.35, y - at.y) < s.size * (s.goal ? SOLID : 1) * at.s);
    return hits.sort((a, b) => a.at.far - b.at.far)[0]?.s.id ?? null;
  }

  // --- time ---

  private wake(): void {
    if (this.frame === 0) { this.last = 0; this.frame = requestAnimationFrame(this.tick); }
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    const dt = Math.min(0.05, this.last ? (time - this.last) / 1000 : 0.016), { view, to } = this;
    if (this.last && !document.hidden) frameTook(time - this.last);
    this.last = time;
    const near = lessMotion() ? 1 : 1 - Math.exp(-dt * EASY);
    if (this.drifts > 0 && !lessMotion() && !this.held.size) { this.drifts -= dt; to.yaw -= DRIFT * dt; }
    if (!this.held.size && Math.abs(this.push) > 0.01) { this.push *= Math.exp(-dt * WINDS_DOWN); to.yaw += this.push * dt; view.yaw += this.push * dt; }
    let far = 0;
    for (const n of ["yaw", "tilt", "k", "z", "x"] as const) { const off = to[n] - view[n]; view[n] += off * near; far = Math.max(far, Math.abs(off) * (n === "z" || n === "x" ? 0.01 : 1)); }
    const rows = this.grove ? Math.max(...[...this.grove.spots.values()].map((s) => s.row)) : 0, rising = this.born < RISE_S + ROW_S * (rows + 3);
    if (rising) this.born += dt;
    const know = this.tree ? this.tree.skills.filter(has).length / this.tree.skills.length : 0;
    this.sun += (know - this.sun) * (lessMotion() ? 1 : 1 - Math.exp(-dt * 1.4));
    const late = this.refresh(dt);
    this.draw();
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

  /** What the distance takes away. */
  private mist(far: number): number {
    return Math.max(0, Math.min(0.6, 0.08 + far / 900));
  }

  private refresh(dt: number): boolean {
    if (!this.grove || !this.w) return false;
    const wants: Want[] = [...this.grove.spots.values()].map((s) => {
      const at = seen(s, this.view, this.w, this.h), skill = this.by.get(s.id)!, dim = this.rests !== null && !this.rests.has(s.id);
      return { id: s.id, yaw: s.angle * 0.5 - this.view.yaw, tilt: this.view.tilt, px: s.size * this.view.k, gold: s.id === this.here, mist: Math.min(0.86, (s.goal ? 0 : this.mist(at.far)) + (dim ? this.dimmed : 0) + (skill.tier === "new" && !skill.ready && !s.goal ? 0.12 : 0)) };
    });
    return this.stones.refresh(wants, dt, FINE);
  }

  // --- one frame ---

  private dress(): void {
    const dot = document.createElement("i");
    document.body.append(dot);
    const read = (value: string) => { dot.style.color = value; return getComputedStyle(dot).color; };
    this.colours = {
      ink: read("var(--ink)"), faint: read("var(--rule-strong)"), wood: read("var(--limb)"), signal: read("var(--signal)"), page: read("var(--page)"), edge: read("var(--edge)"), desk: read("var(--desk)"), partly: read("var(--partly-fill)"), shadow: read("var(--stone-shadow)"),
    };
    dot.remove();
    this.stones.dress(stoneOf(document.body), stoneOf(document.body, true), this.colours.desk);
  }

  private draw(): void {
    const { ctx, canvas, grove, w, h, view } = this, ratio = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!grove || !this.tree) return;
    this.sunAndGround(grove);
    // From the back to the front: pieces of limbs, and stones.
    const parts: { far: number; draw: () => void }[] = [];
    for (const [row, r] of grove.rings.entries()) this.ring(r, row, parts);
    for (const l of grove.limbs) this.limb(l, grove, parts);
    const names: Name[] = [];
    for (const s of grove.spots.values()) {
      const up = this.risen(s.row + 1), at = seen({ ...s, z: s.z - (1 - up) * 60 }, view, w, h), px = s.size * at.s;
      if (up > 0) parts.push({ far: at.far, draw: () => this.stone(s, at, px, up) });
      names.push({ id: s.id, x: at.x, y: s.goal ? at.y - px * SOLID - 10 : at.y + px * 1.04, far: at.far, here: up });
    }
    parts.sort((a, b) => b.far - a.far);
    for (const p of parts) p.draw();
    ctx.globalAlpha = 1;
    this.hear.onNames(names, view.k);
  }

  private sunAndGround(g: Grove): void {
    const { ctx, view, w, h } = this, foot = seen({ x: 0, y: 0, z: g.ground }, view, w, h), rise = this.risen(0);
    // The sun is as high as you have got.
    const sun = seen({ x: 0, y: 0, z: g.ground + (g.top - g.ground - 90) * this.sun }, view, w, h);
    ctx.fillStyle = this.colours.signal;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y + (1 - rise) * 120, SUN * view.k * rise, 0, 2 * Math.PI);
    ctx.fill();
    const rx = g.radius * view.k * rise, ry = rx * Math.sin(view.tilt), deep = 16 * view.k;
    const disc = (y: number, r: number, fill: string) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(foot.x, y, rx * r, ry * r, 0, 0, 2 * Math.PI); ctx.fill(); };
    ctx.fillStyle = this.colours.edge;
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y + deep, rx, ry, 0, 0, Math.PI);
    ctx.ellipse(foot.x, foot.y, rx, ry, 0, Math.PI, 0, true);
    ctx.fill();
    disc(foot.y, 1, this.colours.page);
    for (const s of g.spots.values()) if (s.row === 0) { // they stand on it
      const at = seen({ ...s, z: g.ground }, view, w, h), r = s.size * at.s * 0.78;
      ctx.save();
      ctx.translate(at.x + r * 0.25, at.y);
      ctx.scale(1, Math.max(0.05, Math.sin(view.tilt)));
      const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.5);
      soft.addColorStop(0, this.colours.shadow);
      soft.addColorStop(1, "transparent");
      ctx.globalAlpha = rise;
      ctx.fillStyle = soft;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.restore();
    }
  }

  private limb(l: Limb, g: Grove, parts: { far: number; draw: () => void }[]): void {
    const { ctx, view, w, h, colours } = this, from = this.by.get(l.from ?? ""), to = this.by.get(l.to), row = g.spots.get(l.to)!.row, up = this.risen(row + 0.6);
    const grown = has(from) && has(to), open = has(from) && !grown, dim = this.rests !== null && !(this.rests.has(l.to) && this.rests.has(l.from ?? ""));
    const at = l.path.map((p) => seen(p, view, w, h)), shown = Math.ceil((at.length - 1) * up);
    for (let i = 0; i < shown; i++) {
      const [a, b] = [at[i], at[i + 1]], part = Math.min(1, (at.length - 1) * up - i), mist = Math.min(0.9, this.mist((a.far + b.far) / 2) * 0.9 + (dim ? this.dimmed * 1.2 : 0));
      parts.push({ far: (a.far + b.far) / 2 + 2, draw: () => {
        ctx.globalAlpha = 1 - mist;
        ctx.strokeStyle = grown ? (to?.fading ? colours.partly : colours.wood) : open ? colours.ink : colours.faint;
        ctx.lineWidth = (grown ? l.width * 1.7 + 1 : open ? 2.2 : 1.6) * a.s;
        ctx.lineCap = open ? "round" : "butt";
        ctx.setLineDash(open ? [0.5, 7 * a.s] : []);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part);
        ctx.stroke();
        ctx.setLineDash([]);
      } });
    }
  }

  private ring({ z, radius }: { z: number; radius: number }, row: number, parts: { far: number; draw: () => void }[]): void {
    const { ctx, view, w, h, colours } = this, up = this.risen(row + 0.5), at = Array.from({ length: PIECES + 1 }, (_, i) => { const a = (2 * Math.PI * i) / PIECES; return seen({ x: radius * Math.sin(a), y: radius * Math.cos(a), z }, view, w, h); });
    for (let i = 0; i < PIECES * up; i++) {
      const [a, b] = [at[i], at[i + 1]];
      parts.push({ far: (a.far + b.far) / 2 + 4, draw: () => {
        ctx.globalAlpha = (1 - this.mist(a.far)) * (this.rests ? 0.4 : 1);
        ctx.strokeStyle = colours.faint;
        ctx.lineWidth = 1.25;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } });
    }
  }

  private stone(s: Spot, at: Seen, px: number, up: number): void {
    const { ctx } = this;
    ctx.globalAlpha = Math.min(1, up * 1.6);
    this.stones.put(ctx, s.id, at.x, at.y, px);
  }
}
