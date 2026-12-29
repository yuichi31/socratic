// The garden, drawn: round plots on the ground with a sculpture on each, its ideas in a ring round it, and behind it all
// the sun, as high as what you know. From straight above, a sculpture lies down into the flat shape that belongs to it.
// Everything here is a picture of a moment: scene.ts decides which moment, sculpt/stones.ts makes the sculptures.

import { trace } from "../sculpt/backdrop";
import { solidFor } from "../sculpt/forms";
import type { Stones, Want } from "../sculpt/stones";
import { wrap } from "../ui/wrap";
import { BEAD, LINE, STATUE, TOP, type Grove, type Isle, type Land, type Point, type Sprout } from "./land";
import { elevation, Lens, mix, settle, smooth, type Seen } from "./view";

export const FOLDER_COLORS = 6;
interface Ground { top: string; edge: string; shape: string }
export interface Palette {
  desk: string; ink: string; ink2: string; ink3: string; rule: string; right: string; partly: string; mark: string; onMark: string; paper: string; shadow: string; type: string;
  plain: Ground; folders: Ground[];
  /** How round a cell is: 0 square, 0.55 as it comes. */
  round: number;
}

/** The colours of the page as the canvas needs them: worked out by the browser from the same tokens. */
export function palette(on: HTMLElement): Palette {
  wide.clear(); // the typeface may have changed with the look
  const probe = document.createElement("i");
  probe.hidden = true;
  on.append(probe);
  const ask = (css: string) => { probe.style.color = ""; probe.style.color = css; return getComputedStyle(probe).color; };
  const dark = document.documentElement.dataset.theme === "dark", over = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
  const ground = (hue: string, pct: number): Ground => ({ top: ask(over(hue, pct, "var(--page)")), edge: ask(over(hue, pct * 1.7, over("var(--shade)", dark ? 34 : 9, "var(--page)"))), shape: ask(hue) });
  const out: Palette = {
    desk: ask("var(--desk)"), ink: ask("var(--ink)"), ink2: ask("var(--ink-2)"), ink3: ask("var(--ink-3)"), rule: ask("var(--rule-strong)"), right: ask("var(--right-fill)"), partly: ask("var(--partly-fill)"),
    mark: ask("var(--signal)"), onMark: ask("var(--on-signal)"), paper: ask("var(--paper)"), shadow: ask("var(--stone-shadow)"),
    type: getComputedStyle(document.documentElement).getPropertyValue("--face") || "sans-serif", round: (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--r-tick")) || 0) * 0.11,
    plain: { ...ground("var(--ink)", 0), shape: ask("var(--signal)") }, folders: Array.from({ length: FOLDER_COLORS }, (_, i) => ground(`var(--folder-${i})`, dark ? 15 : 17)),
  };
  probe.remove();
  return out;
}

/** One moment. */
export interface Moment {
  /** Seconds since the map arrived. */
  age: number;
  /** How far an idea has been pulled from its place. */
  pulled: Map<string, { x: number; y: number; z: number }>;
  /** What is being looked at: everything else steps back. Null: nothing in particular. */
  lit: ReadonlySet<string> | null;
  picked: string | null;
  focus: string | null;
  hover: string | null;
  trees: number; // 0 folded away, 1 there
  labels: Map<string, number>; // how visible each name is, kept between frames
  dt: number;
  bridges: readonly { a: string; b: string; kind: string }[];
  stones: Stones;
}
export interface Spot { key: string; x: number; y: number; r: number; far: number }

const EMBLEM = 58; // half the size of what a sculpture lies down into
const RISE_S = 0.8; // a plot takes this long to come up
const EACH_S = 0.09;
const SMALL = 0.5; // pixels to a unit: any smaller and only plots are named
const LAND_S = 0.35; // then its ideas land on it
const FULL_TURN = 2 * Math.PI;

const hueOf = (pal: Palette, color: number | null) => (color === null ? pal.plain : pal.folders[color % FOLDER_COLORS]);
export const isLit = (m: Pick<Moment, "lit">, p: Isle | Grove) => !m.lit || m.lit.has(p.id) || ("beads" in p ? p.beads.some((b) => m.lit!.has(b)) : p.sprouts.some((s) => m.lit!.has(s.key)));
/** How much height shows: none from straight above. */
const upright = (tilt: number) => smooth(tilt * 1.6);

/** The sculptures that are to be seen, and how. */
export function wanted(land: Land, lens: Lens, m: Pick<Moment, "lit">): Want[] {
  const { yaw, tilt } = lens.look;
  return [...land.isles, ...land.groves].map((p, i) => {
    const at = lens.at(p.x, p.y, TOP + STATUE);
    return { id: p.id, yaw: i * 1.7 - yaw, tilt: elevation(tilt), px: STATUE * at.s, gold: false, mist: Math.max(0, Math.min(0.45, at.far / 3600)) + (isLit(m, p) ? 0 : 0.3) };
  });
}

export function paint(ctx: CanvasRenderingContext2D, land: Land, lens: Lens, pal: Palette, m: Moment): Spot[] {
  const { tilt } = lens.look, up = upright(tilt), spots: Spot[] = [], names: Label[] = [], all: (Isle | Grove)[] = [...land.isles, ...land.groves];
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.desk;
  ctx.fillRect(0, 0, lens.w, lens.h);
  const here = (p: Isle | Grove, n: number) => settle((m.age - n * EACH_S) / RISE_S) * ("tree" in p ? smooth(m.trees) : 1);
  const quiet = (id: string) => (m.lit && !m.lit.has(id) ? 0.3 : 1);
  sun(ctx, land, lens, pal, up * settle(m.age / 1.6));

  // What has something in common: a line on the ground from plot to plot. Which ideas it is shows when one is picked.
  const own = m.picked ?? m.hover;
  for (const t of land.ties) {
    const [a, b] = [all[t.a], all[t.b]];
    if (!a || !b) continue;
    const p = lens.at(a.x, a.y), q = lens.at(b.x, b.y);
    ctx.globalAlpha = Math.min(here(a, t.a), here(b, t.b)) * (m.lit && !(m.lit.has(a.id) || m.lit.has(b.id)) ? 0.25 : 1);
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = Math.min(5, 1 + t.count * 0.8) * Math.min(1.4, (p.s + q.s) / 2);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  }

  for (const { p, n } of all.map((p, n) => ({ p, n, far: lens.at(p.x, p.y).far })).sort((a, b) => b.far - a.far)) plot(ctx, p, lens, pal, here(p, n), up, isLit(m, p) ? 1 : 0.45, m.picked === p.id);
  ctx.globalAlpha = 1;

  // --- what stands on the plots ---
  const statues: Statue[] = [], standing: { far: number; draw: () => void }[] = [], bead = new Map<string, { at: Seen; alpha: number }>();
  all.forEach((p, n) => {
    const rise = here(p, n), at = lens.at(p.x, p.y, (TOP + STATUE) * up), foot = lens.at(p.x, p.y, TOP * up), title = "tree" in p ? p.tree.title : p.title, hue = hueOf(pal, p.color);
    if (rise <= 0.01) return;
    standing.push({ far: foot.far, draw: () => {
      if (up < 0.99) { // lying down
        ctx.globalAlpha = (1 - up) * rise * (isLit(m, p) ? 1 : 0.3);
        ctx.fillStyle = hue.shape;
        trace(ctx, title, "tree" in p ? solidFor(title) : undefined, foot.x, foot.y, EMBLEM * foot.s * mix(0.6, 1, rise));
        ctx.fill();
      }
      if (up > 0.01) {
        ctx.globalAlpha = up * rise * (isLit(m, p) ? 1 : 0.4);
        m.stones.put(ctx, p.id, at.x, at.y + (1 - rise) * 50 * at.s, STATUE * at.s);
      }
    } });
    const front = lens.at(p.x, p.y, 0), y = front.y + p.r * front.s * Math.sin(elevation(tilt)) + TOP * up * front.s * 0.6, tall = size(front.s, 13, 20), font = `550 ${tall}px ${pal.type}`, lines = folded(ctx, title, font, p.r * 2 * front.s * TITLE_OVERHANG);
    const name: Label = { key: p.id, lines, shy: lines.length > 2, x: front.x, y, off: 7, side: "below", font, size: tall, ink: pal.ink, alpha: rise * (isLit(m, p) ? 1 : 0.35), halo: pal.paper, plate: true, far: foot.far, high: 400 + rank(p.id, m) };
    names.push(name);
    if (up <= 0.5) { const flat = EMBLEM * 0.85 * foot.s; statues.push({ key: p.id, far: -Infinity, x0: foot.x - flat, x1: foot.x + flat, y0: foot.y - flat, y1: foot.y + flat }); }
    if (up > 0.5) { // else over its head
      names.push({ ...name, key: `${p.id}^`, unless: p.id, y: at.y - STATUE * at.s, off: 4, side: "above", high: name.high - 1 });
      const half = STATUE * 0.42 * at.s;
      statues.push({ key: p.id, far: foot.far, x0: at.x - half, x1: at.x + half, y0: at.y - STATUE * at.s, y1: foot.y });
    }
  });

  for (const b of land.beads.values()) {
    const n = b.isles[0], isle = land.isles[n], k = isle.beads.indexOf(b.id), fall = smooth((m.age - n * EACH_S - LAND_S - k * 0.04) / 0.7), pull = m.pulled.get(b.id) ?? { x: 0, y: 0, z: 0 };
    const at = lens.at(b.x + pull.x, b.y + pull.y, (TOP + BEAD) * up + pull.z + (1 - fall) * 90 * up), alpha = fall * quiet(b.id);
    bead.set(b.id, { at, alpha });
    standing.push({ far: at.far, draw: () => {
      ctx.globalAlpha = alpha;
      drop(ctx, at, BEAD * at.s, b.ink, b.tier === "solid" ? pal.right : b.tier === "shaky" ? pal.partly : pal.ink, b.tier === "new" ? pal.ink3 : pal.ink, pal, m.picked === b.id || m.hover === b.id);
      if (b.shared) { ctx.strokeStyle = pal.ink; ctx.lineWidth = 1.3 * at.s; cell(ctx, at, (BEAD + 3.5) * at.s, pal); ctx.stroke(); }
    } });
    spots.push({ key: b.id, x: at.x, y: at.y, r: BEAD * at.s, far: at.far });
    names.push({ key: b.id, lines: b.lines, shy: at.s < SMALL, x: at.x, y: at.y, off: (BEAD + 2) * at.s, side: "below", font: `${m.picked === b.id ? 600 : 500} ${size(at.s, 11.5, 16)}px ${pal.type}`, size: size(at.s, 11.5, 16), ink: pal.ink, alpha, halo: hueOf(pal, isle.color).top, high: (b.shared ? 60 : 20) + b.ink * 20 + rank(b.id, m) });
  }
  if (m.trees > 0.01) for (const g of land.groves) for (const p of g.sprouts) if (!p.goal) {
    const at = lens.at(p.x, p.y, (TOP + BEAD) * up), alpha = smooth(m.trees) * smooth((m.age - 0.7) / 0.8) * (m.lit && !m.lit.has(p.key) && !m.lit.has(g.id) ? 0.3 : 1);
    standing.push({ far: at.far, draw: () => sprout(ctx, p, at, pal, alpha, m) });
    spots.push({ key: p.key, x: at.x, y: at.y, r: BEAD * at.s, far: at.far });
    names.push({ key: p.key, lines: p.lines, shy: at.s < SMALL && !p.next, x: at.x, y: at.y, off: (BEAD + 2) * at.s, side: "below", font: `500 ${size(at.s, 11.5, 16)}px ${pal.type}`, size: size(at.s, 11.5, 16), ink: p.skill.tier === "new" ? pal.ink2 : pal.ink, alpha, halo: hueOf(pal, g.color).top, mark: p.next, high: (p.next ? 90 : 24) + rank(p.key, m) });
  }
  // The goal is the sculpture itself.
  for (const g of land.groves) { const goal = g.sprouts.find((p) => p.goal); if (goal && m.trees > 0.5) { const at = lens.at(g.x, g.y, (TOP + STATUE) * up); spots.push({ key: goal.key, x: at.x, y: at.y, r: STATUE * 0.5 * at.s, far: at.far }); } }

  for (const s of standing.sort((a, b) => b.far - a.far)) s.draw();
  ctx.globalAlpha = 1;

  // How the idea in hand is connected, over everything.
  if (own) for (const l of m.bridges) {
    if (own !== l.a && own !== l.b) continue;
    const p = bead.get(l.a), q = bead.get(l.b), A = land.beads.get(l.a), B = land.beads.get(l.b);
    if (p && q && A && B) arc(ctx, lens, p.at, q.at, A, B, up, pal, l.kind === "like");
  }
  if (own) for (const r of land.roots) {
    if (own !== r.bead && own !== r.sprout) continue;
    const p = spots.find((x) => x.key === r.sprout), q = bead.get(r.bead), s = land.groves.flatMap((g) => g.sprouts).find((x) => x.key === r.sprout), B = land.beads.get(r.bead);
    if (p && q && s && B && m.trees > 0.5) arc(ctx, lens, p, q.at, s, B, up, pal, false);
  }
  write(ctx, names, spots, statues, lens, pal, m);

  const ring = m.focus && spots.find((s) => s.key === m.focus);
  if (ring) { const r = ring.r + 6; ctx.strokeStyle = pal.ink; ctx.lineWidth = 2.5; cell(ctx, ring, r, pal); ctx.stroke(); }
  return spots;
}

function sun(ctx: CanvasRenderingContext2D, land: Land, lens: Lens, pal: Palette, here: number): void {
  if (here < 0.01) return;
  const r = Math.min(lens.w, lens.h) * 0.3;
  ctx.globalAlpha = here;
  ctx.fillStyle = pal.mark;
  ctx.beginPath();
  ctx.arc(lens.w / 2, lens.h * mix(0.56, 0.24, land.known) + (1 - here) * r, r, 0, FULL_TURN);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function plot(ctx: CanvasRenderingContext2D, p: Isle | Grove, lens: Lens, pal: Palette, here: number, up: number, strong: number, picked: boolean): void {
  if (here <= 0.01) return;
  const g = hueOf(pal, p.color), high = lens.at(p.x, p.y, TOP * up * here), low = lens.at(p.x, p.y, 0), r = p.r * mix(0.7, 1, here), flat = Math.sin(elevation(lens.look.tilt));
  const disc = (at: Seen, by = 1) => { ctx.beginPath(); ctx.ellipse(at.x, at.y, r * by * at.s, r * by * at.s * flat, 0, 0, FULL_TURN); };
  ctx.globalAlpha = here;
  if (low.y - high.y > 0.5) {
    ctx.fillStyle = g.edge;
    disc(low); ctx.fill();
    ctx.fillRect(low.x - r * low.s, high.y, 2 * r * low.s, low.y - high.y);
  }
  ctx.fillStyle = g.top;
  disc(high); ctx.fill();
  if (strong < 1) { ctx.globalAlpha = here * (1 - strong); ctx.fillStyle = pal.desk; disc(high); ctx.fill(); ctx.globalAlpha = here; }
  if (picked) { ctx.strokeStyle = pal.ink; ctx.lineWidth = 2; disc(high); ctx.stroke(); }
  // The shadow at the foot of what stands there
  if (up > 0.05) {
    const w = STATUE * 0.72 * high.s;
    ctx.save();
    ctx.translate(high.x + w * 0.2, high.y);
    ctx.scale(1, flat);
    const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, w);
    soft.addColorStop(0, pal.shadow);
    soft.addColorStop(1, "transparent");
    ctx.globalAlpha = here * up * strong;
    ctx.fillStyle = soft;
    ctx.beginPath(); ctx.arc(0, 0, w, 0, FULL_TURN); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** From one idea to another, over the heads of the rest. */
function arc(ctx: CanvasRenderingContext2D, lens: Lens, p: Point, q: Point, a: Point, b: Point, up: number, pal: Palette, dotted: boolean): void {
  const long = Math.hypot(b.x - a.x, b.y - a.y), side = (1 - up) * 0.13, top = lens.at((a.x + b.x) / 2 - (b.y - a.y) * side, (a.y + b.y) / 2 + (b.x - a.x) * side, (40 + long * 0.45) * up);
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  for (const [colour, wide] of [[pal.desk, 7], [pal.ink, 2.5]] as const) { // a light edge, so that it can cross anything
    ctx.strokeStyle = colour;
    ctx.lineWidth = wide;
    ctx.setLineDash(dotted && colour === pal.ink ? [0.5, 7] : []);
    line(ctx, p, q, top, BEAD + 3);
  }
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
}

function sprout(ctx: CanvasRenderingContext2D, p: Sprout, at: Seen, pal: Palette, alpha: number, m: Moment): void {
  const { skill } = p, had = skill.tier === "growing" || skill.tier === "solid";
  ctx.globalAlpha = alpha;
  drop(ctx, at, BEAD * at.s, skill.tier === "new" ? 0 : Math.max(0.12, skill.score / 100), skill.tier === "solid" ? pal.right : skill.tier === "shaky" ? pal.partly : pal.ink, had || skill.ready || skill.tier === "shaky" ? pal.ink : pal.ink3, pal, m.picked === p.key || m.hover === p.key);
}

const TITLE_OVERHANG = 1.25; // a title may be this much wider than its plot before it takes a second line
/** A title in as many lines as it needs to stay over its own plot, three at most. */
function folded(ctx: CanvasRenderingContext2D, text: string, font: string, room: number): string[] {
  ctx.font = font;
  const all = ctx.measureText(text).width;
  if (all <= room) return [text];
  for (let max = Math.ceil(text.length / Math.min(3, Math.ceil(all / room))) + 2; ; max += 2) {
    const lines = wrap(text, max);
    if (lines.join(" ") === text) return lines;
  }
}
const size = (s: number, least: number, most: number) => Math.round(Math.min(most, Math.max(least, least * 0.55 + (least + most) * 0.24 * s)) * 2) / 2;
const rank = (key: string, m: Moment) => (m.picked === key ? 2000 : m.hover === key ? 1500 : m.lit?.has(key) ? 600 : 0) + (m.labels.get(key) ?? 0) * 26; // what is shown stays, or names would flicker

/** From rim to rim, bent through a point. */
function line(ctx: CanvasRenderingContext2D, a: Point & { s?: number }, b: Point & { s?: number }, by: Point, gap: number): void {
  const cut = (p: Point & { s?: number }, q: Point) => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1, g = Math.min(d * 0.45, gap * (p.s ?? 1)); return { x: p.x + ((q.x - p.x) / d) * g, y: p.y + ((q.y - p.y) / d) * g }; };
  const c = { x: by.x * 2 - (a.x + b.x) / 2, y: by.y * 2 - (a.y + b.y) / 2 }, p = cut(a, c), q = cut(b, c);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.quadraticCurveTo(c.x, c.y, q.x, q.y); ctx.stroke();
}

/** A cell, filled from the bottom as far as it is known. */
function drop(ctx: CanvasRenderingContext2D, at: Point, r: number, full: number, hue: string, rim: string, pal: Palette, strong: boolean): void {
  const x = at.x - r, y = at.y - r, d = r * 2, share = Math.min(1, full);
  ctx.fillStyle = share < 1 ? pal.paper : hue;
  cell(ctx, at, r, pal);
  ctx.fill();
  if (share > 0 && share < 1) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = hue;
    ctx.fillRect(x, y + d * (1 - share), d, d * share);
    ctx.restore();
  }
  ctx.strokeStyle = rim;
  ctx.lineWidth = (strong ? 3 : 1.4) * Math.min(1.5, Math.max(0.75, r / BEAD));
  cell(ctx, at, r, pal);
  ctx.stroke();
}

function cell(ctx: CanvasRenderingContext2D, at: Point, r: number, pal: Palette): void {
  ctx.beginPath();
  ctx.roundRect(at.x - r, at.y - r, r * 2, r * 2, r * pal.round);
}

// --- names: the most useful ones that fit, and they come and go softly ---

interface Label { key: string; lines: string[]; x: number; y: number; off: number; side: "above" | "below"; font: string; size: number; ink: string; halo: string; alpha: number; high: number; mark?: boolean;
  /** Seen from too far away to be written over its plot. */
  shy?: boolean;
  /** On a plate of its own. */
  plate?: boolean;
  /** How far away it is: a plate may cover a sculpture behind it. */
  far?: number;
  /** Only when that name found no place. */
  unless?: string }
interface Rect { x0: number; y0: number; x1: number; y1: number }
interface Statue extends Rect { key: string; far: number }
const wide = new Map<string, number>();

function write(ctx: CanvasRenderingContext2D, names: Label[], spots: readonly Spot[], statues: readonly Statue[], lens: Lens, pal: Palette, m: Moment): void {
  const taken: Rect[] = [], there = new Set<string>(), hits = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const beads = spots.map((s): Rect & { key: string } => ({ key: s.key, x0: s.x - s.r * 0.85, x1: s.x + s.r * 0.85, y0: s.y - s.r * 0.85, y1: s.y + s.r * 0.85 }));
  const fade = 1 - Math.exp(-m.dt * 7);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  for (const n of names.sort((a, b) => b.high - a.high)) {
    ctx.font = n.font;
    const key = `${n.font}${n.lines.join("|")}`, step = Math.max(n.size * 1.2, (LINE * n.size) / 15);
    let w = wide.get(key);
    if (w === undefined) wide.set(key, (w = Math.max(...n.lines.map((t) => ctx.measureText(t).width))));
    const tall = n.lines.length * step, top = n.side === "below" ? n.y + n.off + 2 : n.y - n.off - tall - 2, rim = n.plate ? 8 : 3, box = { x0: n.x - w / 2 - rim, x1: n.x + w / 2 + rim, y0: top - (n.plate ? 3 : 0), y1: top + tall + (n.plate ? 3 : 0) };
    const off = box.x1 < 0 || box.y1 < 0 || box.x0 > lens.w || box.y0 > lens.h, first = n.high >= 600;
    const fits = !off && (first || !n.shy) && !taken.some((t) => hits(t, box)) && (first || n.high >= 300 || !beads.some((b) => b.key !== n.key && hits(b, box))) && (n.key === m.picked || n.key === m.hover || !statues.some((s) => s.far < (n.far ?? Infinity) && hits(s, box))) && !(n.unless && there.has(n.unless));
    if (fits) { taken.push(box); there.add(n.key); }
    const was = m.labels.get(n.key) ?? 0, now = was + ((fits ? 1 : 0) - was) * (m.dt > 1 ? 1 : fade);
    m.labels.set(n.key, now < 0.01 ? 0 : now > 0.99 ? 1 : now);
    const a = now * n.alpha;
    if (a < 0.02 || off) continue;
    ctx.globalAlpha = a;
    if (n.mark) {
      ctx.fillStyle = pal.mark;
      n.lines.forEach((t, i) => { const lw = ctx.measureText(t).width; ctx.beginPath(); ctx.roundRect(n.x - lw / 2 - 7, top + i * step + step * 0.02, lw + 14, step, step * 0.5 * pal.round); ctx.fill(); });
    } else if (n.plate) {
      ctx.fillStyle = n.halo;
      ctx.beginPath(); ctx.roundRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, n.size * 0.55 * pal.round); ctx.fill();
    } else {
      ctx.strokeStyle = n.halo;
      ctx.lineWidth = n.size * 0.3;
      n.lines.forEach((t, i) => ctx.strokeText(t, n.x, top + (i + 0.78) * step));
    }
    ctx.fillStyle = n.mark ? pal.onMark : n.ink;
    n.lines.forEach((t, i) => ctx.fillText(t, n.x, top + (i + 0.78) * step));
  }
  ctx.globalAlpha = 1;
}
