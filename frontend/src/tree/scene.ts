// The tree as a hill that stands there: the camera, taking hold of it, and one frame of it. What stands where is in
// grove.ts, the stones are in sculpt/stones.ts, and the names over it are buttons that Stand.tsx keeps in place.

import type { SkillTreeData, TreeSkill } from "../api";
import { frameTook } from "../sculpt/marble";
import { stoneOf } from "../sculpt/paint";
import { Stones, type Want } from "../sculpt/stones";
import { lessMotion } from "../ui/motion";
import { behind, fitted, type Grove, RISE, type Seen, seen, SOLID, type Spot, type Stretch, TILT, type View } from "./grove";

const LOWEST = 0.14, HIGHEST = 1.2; // above the horizon
const PX_PER_RAD = 210, FASTEST = 7, WINDS_DOWN = 2.1;
const EASY = 4.6, GENTLE = 1.55, ARRIVES_S = 2.6; // how quickly the camera gets where it is going, per second; the first time it takes its time
const SWAY = 0.075, SWAYS_S = 60, SWAY_PACE = 0.4; // it turns a little to and fro by itself, until you touch it
const NEAREST = 3.4, FURTHEST = 0.55; // of the zoom that shows all of it
const TAP_PX = 5;
const RISE_S = 0.9, ROW_S = 0.15; // how it comes up, row after row
const SUN = 0.56; // of the hill's radius
const ROUND = 40; // corners of half a terrace
const FINE = 2; // pixels of a stone's picture to one of the screen: they are small, and their edges matter
const LEAST = 0.05; // even a new skill has a first cut

export interface Name { id: string; x: number; y: number; far: number; /** 0 to 1 */ here: number; /** On the other side of the hill, 0 to 1. */ behind: number }
export interface Showing { picked: string | null; asking: string | null; hover: string | null }
interface Colours { ink: string; wood: string; signal: string; page: string; wall: string; lit: string; rim: string; desk: string; partly: string; shadow: string }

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
  private arriving = ARRIVES_S; private touched = false;
  private born = 0; // seconds since it began to come up
  private sun = 0;
  private wall: CanvasGradient | null = null;
  private push = 0;
  private drifts = SWAYS_S;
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
      const first = !this.w; // the tree may be there before its size is known
      this.w = e.contentRect.width;
      this.h = e.contentRect.height;
      this.fit(first);
      if (first) this.fromTheSummit();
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
    const turn = { ArrowLeft: 0.35, ArrowRight: -0.35 }[e.key], go = { ArrowUp: RISE, ArrowDown: -RISE }[e.key];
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
    return Math.max(0, Math.min(0.4, far / 1800));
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
      ink: read("var(--ink)"), wood: read("var(--limb)"), signal: read("var(--signal)"), page: read("var(--page)"), wall: read("var(--terrace-dark)"), lit: read("var(--terrace)"), rim: read("var(--terrace-rim)"), desk: read("var(--desk)"), partly: read("var(--partly-fill)"), shadow: read("var(--stone-shadow)"),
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
    this.sunUp(grove);
    this.shadeHill(grove);
    const names: Name[] = [];
    this.terrace(grove, 0, names);
    ctx.globalAlpha = 1;
    this.hear.onNames(names, view.k);
  }

  /** As high as you have got. */
  private sunUp(g: Grove): void {
    const { ctx, view, w, h } = this, rise = this.risen(0), r = g.radius * SUN;
    const sun = seen({ x: 0, y: 0, z: g.ground + (g.top - g.ground) * (0.2 + 0.65 * this.sun) }, view, w, h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.colours.signal;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y + (1 - rise) * 120, r * view.k * rise, 0, 2 * Math.PI);
    ctx.fill();
  }

  private z(g: Grove, row: number): number {
    return g.terraces[row].z - (1 - this.risen(row * 0.6)) * RISE * 1.4;
  }

  /** The outline of a terrace: the half towards you, or the other one. */
  private half(radius: number, z: number, front: boolean): Seen[] {
    const { view, w, h } = this, from = view.yaw + (front ? -0.5 : 0.5) * Math.PI;
    return Array.from({ length: ROUND + 1 }, (_, i) => { const a = from + (Math.PI * i) / ROUND; return seen({ x: radius * Math.sin(a), y: radius * Math.cos(a), z }, view, w, h); });
  }
  private along(points: readonly Seen[], start = true): void {
    points.forEach((p, i) => (i || !start ? this.ctx.lineTo(p.x, p.y) : this.ctx.moveTo(p.x, p.y)));
  }

  /** The light comes from the left: the walls get darker to the right. */
  private shadeHill(g: Grove): void {
    const { ctx, view, w, colours } = this, r = g.radius * view.k * 1.1, wall = ctx.createLinearGradient(w / 2 + view.x - r, 0, w / 2 + view.x + r, 0);
    wall.addColorStop(0, colours.lit);
    wall.addColorStop(1, colours.wall);
    this.wall = wall;
  }

  /** A terrace and everything above it, from the back to the front. */
  private terrace(g: Grove, row: number, names: Name[]): void {
    const { ctx, view, w, h, colours } = this, t = g.terraces[row], here = this.risen(row * 0.6);
    if (here > 0) {
      const z = this.z(g, row), foot = row ? this.z(g, row - 1) : g.ground, rim = this.half(t.radius, z, true);
      ctx.globalAlpha = Math.min(1, here * 2);
      ctx.fillStyle = this.wall!;
      ctx.beginPath(); this.along(this.half(t.radius, foot, true)); this.along([...rim].reverse(), false); ctx.closePath(); ctx.fill();
      ctx.fillStyle = colours.page;
      ctx.beginPath(); this.along(rim); this.along(this.half(t.radius, z, false), false); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = colours.rim; // the edge catches the light
      ctx.lineWidth = 1.25;
      ctx.beginPath(); this.along(rim); ctx.stroke();
    }
    const stones = [...g.spots.values()].filter((s) => s.row === row).map((s) => {
      const up = this.risen(row * 0.6 + 2), at = seen({ ...s, z: s.z + (1 - up) * 46 }, view, w, h), px = s.size * at.s;
      names.push({ id: s.id, x: at.x, y: s.goal ? at.y - px * SOLID - 10 : at.y + px * 1.02, far: at.far, here: up, behind: behind(s, view) });
      return { s, at, px, up, front: s.goal || behind(s, view) === 0 };
    }).sort((a, b) => b.at.far - a.at.far);
    const put = (front: boolean) => {
      this.trails(g, row, front);
      for (const x of stones) if (x.front === front && x.up > 0) { this.shade(x.s, x.up); this.stone(x.s, x.at, x.px, x.up); }
    };
    put(false);
    if (row + 1 < g.terraces.length) this.terrace(g, row + 1, names);
    put(true);
  }

  private trails(g: Grove, row: number, front: boolean): void {
    const { ctx, view, w, h, colours } = this;
    for (const l of g.limbs) {
      const from = this.by.get(l.from ?? ""), to = this.by.get(l.to), grown = has(from) && has(to), open = has(from) && !grown && l.to === this.here;
      const chosen = this.rests !== null, on = chosen && this.rests!.has(l.to) && this.rests!.has(l.from ?? "");
      if (chosen ? !on : !grown && !open) continue; // the ways that are still far off show when their skill is looked at
      const up = this.risen(g.spots.get(l.to)!.row * 0.6 + 1.6);
      if (up <= 0) continue;
      ctx.strokeStyle = grown && to?.fading ? colours.partly : grown ? colours.wood : colours.ink;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const part of l.trail) if (part.row === row) for (const run of this.towards(part, front)) {
        const at = run.map((p) => seen(p, view, w, h));
        ctx.globalAlpha = up;
        ctx.lineWidth = (grown ? 2 + l.width * 0.9 : 2.4) * at[0].s;
        ctx.setLineDash(grown ? [] : [0.5, 7 * at[0].s]);
        ctx.beginPath(); this.along(at); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /** What of it lies on this side of the hill, or on the other: a wall there isn't seen at all. */
  private towards({ path, wall }: Stretch, front: boolean): Stretch["path"][] {
    if (wall) return front && behind(path[0], this.view) === 0 ? [path] : [];
    const runs: Stretch["path"][] = [];
    let run: Stretch["path"] = [];
    for (const p of path) if ((behind(p, this.view) === 0) === front) run.push(p); else { if (run.length > 1) runs.push(run); run = []; }
    if (run.length > 1) runs.push(run);
    return runs;
  }

  /** The shadow at its foot. */
  private shade(s: Spot, up: number): void {
    const { ctx, view, w, h } = this, at = seen({ ...s, z: s.z - s.size * (s.goal ? SOLID : 0.96) }, view, w, h), r = s.size * at.s * (s.goal ? 0.62 : 0.95);
    ctx.save();
    ctx.translate(at.x + r * 0.22, at.y);
    ctx.scale(1, Math.max(0.05, Math.sin(view.tilt)));
    const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    soft.addColorStop(0, this.colours.shadow);
    soft.addColorStop(1, "transparent");
    ctx.globalAlpha = up;
    ctx.fillStyle = soft;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }

  private stone(s: Spot, at: Seen, px: number, up: number): void {
    const { ctx } = this;
    ctx.globalAlpha = Math.min(1, up * 1.6);
    this.stones.put(ctx, s.id, at.x, at.y, px);
  }
}
