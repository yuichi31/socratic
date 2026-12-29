// The map, drawn like an old survey: land in pale contour lines on graph paper, ideas as cells on pins, and trees that
// stand up from the page as it tilts.
// Everything here is a picture of a moment: scene.ts decides which moment.

import type { Isle, Land, Limb, Plate, Shelf, Sprout } from "./land";
import { BEAD, LINE } from "./land";
import type { Point } from "./contour";
import { wrap } from "../ui/wrap";
import { Lens, mix, settle, smooth, type Seen } from "./view";

export const FOLDER_COLORS = 6;
type Name = "desk" | "grid" | "ink" | "ink2" | "ink3" | "rule" | "pen" | "right" | "partly" | "mark" | "onMark" | "paper" | "root" | "type";
interface Ground { land: [string, string, string]; edge: [string, string, string]; line: string; wash: string; shore: string; name: string }
export interface Palette extends Record<Name, string> { plain: Ground; folders: Ground[]; dark: boolean;
  /** How round a cell is: 0 square, 0.55 as it comes. */
  round: number }

/** The colours of the page as the canvas needs them: worked out by the browser from the same tokens. */
export function palette(on: HTMLElement): Palette {
  wide.clear(); // the typeface may have changed with the look
  const probe = document.createElement("i");
  probe.hidden = true;
  on.append(probe);
  const ask = (css: string) => { probe.style.color = ""; probe.style.color = css; return getComputedStyle(probe).color; };
  const dark = document.documentElement.dataset.theme === "dark";
  const over = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
  const ground = (hue: string, pcts: [number, number, number]): Ground => {
    const land = pcts.map((p) => over(hue, p, "var(--page)")) as [string, string, string];
    return {
      land: land.map(ask) as [string, string, string], edge: land.map((l) => ask(over("var(--shade)", dark ? 30 : 5, l))) as [string, string, string],
      line: ask(over(hue, dark ? 34 : 38, "var(--page)")), wash: ask(over(hue, dark ? 9 : 10, "var(--desk)")), shore: ask(over(hue, 70, "var(--desk)")), name: ask(over(hue, dark ? 55 : 42, "var(--ink)")),
    };
  };
  const out: Palette = {
    type: getComputedStyle(document.documentElement).getPropertyValue("--face") || "sans-serif",
    desk: ask("var(--desk)"), grid: ask("var(--rule)"), ink: ask("var(--ink)"), ink2: ask("var(--ink-2)"), ink3: ask("var(--ink-3)"), rule: ask("var(--rule-strong)"),
    pen: ask("var(--pen)"), right: ask("var(--right-fill)"), partly: ask("var(--partly-fill)"), mark: ask("var(--signal)"), onMark: ask("var(--on-signal)"),
    paper: ask("var(--paper)"), root: ask("var(--ink-3)"),
    plain: ground("var(--ink-3)", dark ? [8, 17, 26] : [3, 12, 21]), round: (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--r-tick")) || 0) * 0.11,
    folders: Array.from({ length: FOLDER_COLORS }, (_, i) => ground(`var(--folder-${i})`, dark ? [12, 22, 32] : [10, 20, 31])), dark,
  };
  probe.remove();
  return out;
}

/** One moment. */
export interface Moment {
  /** Seconds since the map arrived. */
  age: number;
  /** How far a bead has been pulled from its place. */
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
}
export interface Spot { key: string; x: number; y: number; r: number }

const PIN = 21; // how high a bead stands above the land
const RISE_S = 0.45; // an island takes this long to come up
const EACH_S = 0.05;
const LAND_S = 0.2; // then its ideas land on it

export function paint(ctx: CanvasRenderingContext2D, land: Land, lens: Lens, pal: Palette, m: Moment): Spot[] {
  const { tilt } = lens.look, spots: Spot[] = [], names: Label[] = [];
  const up = smooth(tilt * 1.15); // how much height shows
  ctx.fillStyle = pal.desk;
  ctx.fillRect(0, 0, lens.w, lens.h);
  floor(ctx, land, lens, pal);

  const order = land.isles.map((i, n) => ({ n, far: lens.at(i.x, i.y).far }));
  const arrived = (n: number) => settle((m.age - n * EACH_S) / RISE_S);
  const quiet = (id: string) => (m.lit && !m.lit.has(id) ? 0.34 : 1);

  for (const shelf of land.shelves) sea(ctx, shelf, lens, pal, smooth(m.age / 1.4), names);
  for (const { n } of order.sort((a, b) => b.far - a.far)) isle(ctx, land.isles[n], lens, pal, arrived(n), up, m.lit !== null && !land.isles[n].beads.some((b) => m.lit!.has(b)) && !m.lit.has(land.isles[n].id));
  for (const g of land.groves) if (m.trees > 0.01) plates(ctx, g.plates, g.color === null ? pal.plain : pal.folders[g.color % FOLDER_COLORS], pal, lens, { x: g.x, y: g.y - g.tall * 0.42 }, smooth(m.trees) * settle((m.age - 0.5) / RISE_S), up, false, 1 - 0.46 * up);

  // Where every bead is right now.
  const bead = new Map<string, { at: Seen; foot: Seen; alpha: number }>();
  for (const b of land.beads.values()) {
    const n = Math.min(...b.isles, land.isles.length), rise = arrived(n), k = land.isles[n]?.beads.indexOf(b.id) ?? 0;
    const drop = smooth((m.age - n * EACH_S - LAND_S - k * 0.045) / 0.7), pull = m.pulled.get(b.id) ?? { x: 0, y: 0, z: 0 };
    const ground = b.ground * rise * up, z = ground + PIN * up + pull.z + (1 - drop) * (60 + 60 * up);
    bead.set(b.id, { at: lens.at(b.x + pull.x, b.y + pull.y, z), foot: lens.at(b.x, b.y, ground), alpha: drop * quiet(b.id) });
  }

  // Strings along the ground and bridges between islands.
  ctx.lineCap = "butt";
  for (const [a, b] of land.threads) {
    const p = bead.get(a)!, q = bead.get(b)!;
    ctx.globalAlpha = Math.min(p.alpha, q.alpha) * 0.85;
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1.5 * Math.min(1.4, (p.at.s + q.at.s) / 2);
    line(ctx, p.at, q.at, { x: (p.at.x + q.at.x) / 2, y: (p.at.y + q.at.y) / 2 }, BEAD);
  }
  m.bridges.forEach((l, i) => {
    const p = bead.get(l.a), q = bead.get(l.b);
    if (!p || !q) return;
    const A = land.beads.get(l.a)!, B = land.beads.get(l.b)!, own = m.picked ?? m.hover, lit = own === l.a || own === l.b, here = smooth((m.age - 1.5 - i * 0.07) / 0.9);
    const long = Math.hypot(B.x - A.x, B.y - A.y), side = (1 - up) * 0.13, top = lens.at((A.x + B.x) / 2 - (B.y - A.y) * side, (A.y + B.y) / 2 + (B.x - A.x) * side, (30 + long * 0.42) * up);
    ctx.globalAlpha = here * (lit ? 1 : own || m.lit ? 0.07 : 0.4);
    ctx.strokeStyle = pal.pen;
    ctx.lineWidth = (lit ? 2.8 : 1.6) * Math.min(1.3, Math.max(0.7, top.s));
    ctx.setLineDash(l.kind === "like" ? [2, 5] : []);
    line(ctx, p.at, q.at, top, BEAD + 3);
    ctx.setLineDash([]);
  });
  ctx.globalAlpha = 1;

  // Trees, folded flat on the page or standing on it.
  const standing: { far: number; draw: () => void }[] = [];
  if (m.trees > 0.01) {
    land.groves.forEach((g, n) => {
      const grown = smooth(m.trees) * smooth((m.age - 1.1 - n * 0.2) / 1.6), quietTree = m.lit && !m.lit.has(g.id) && !g.sprouts.some((p) => m.lit!.has(p.key));
      const fold = up * (Math.PI / 2), c = Math.cos(fold), s = Math.sin(fold), back = g.tall * 0.42 * up;
      const place = (x: number, h: number, turn: number): Seen => {
        const lean = turn * 0.42 * up; // off the page, a tree has a back and a front
        return lens.at(g.x + x * Math.cos(lean), g.y - back - h * c + x * Math.sin(lean) * 0.9, TREE_FOOT * up + h * s);
      };
      const at = new Map(g.sprouts.map((p) => [p.key, place(p.x * grown, p.up * grown, p.turn / Math.PI)]));
      for (const l of g.limbs) limb(ctx, l, l.from ? at.get(l.from.key)! : place(l.to.x * grown, 0, l.to.turn / Math.PI), at.get(l.to.key)!, pal, grown * (quietTree ? 0.3 : 1));
      for (const p of g.sprouts) {
        const q = at.get(p.key)!, alpha = grown * (m.lit && !m.lit.has(p.key) && !m.lit.has(g.id) ? 0.34 : 1);
        standing.push({ far: q.far, draw: () => sprout(ctx, p, q, pal, alpha, m) });
        spots.push({ key: p.key, x: q.x, y: q.y, r: (p.goal ? 15 : 10) * q.s });
        const said = p.goal ? { font: `550 ${size(q.s, 15, 21)}px ${pal.type}`, high: 380 } : { font: `500 ${size(q.s, 12, 16)}px ${pal.type}`, high: p.next ? 70 : 34 };
        names.push({ key: p.key, lines: p.lines, x: q.x, y: q.y, off: (p.goal ? 19 : 11) * q.s, side: p.goal ? "above" : "below", size: p.goal ? size(q.s, 15, 21) : size(q.s, 12, 16), ink: p.skill.tier === "new" && !p.goal ? pal.ink2 : pal.ink, alpha, halo: pal.desk, mark: p.next, ...said, high: said.high + rank(p.key, m) });
      }
    });
    // Roots: from a skill to where its ideas are on the map. From far away, one rope to each island is enough.
    const own = m.picked ?? m.hover, about = own !== null && land.roots.some((r) => r.bead === own || r.sprout === own);
    ctx.strokeStyle = pal.root;
    ctx.setLineDash([5, 5]);
    if (!about) for (const r of land.ropes) {
      const g = land.groves[r.grove], q = bead.get(r.bead)!, foot = lens.at(g.x, g.y - g.tall * 0.42 * up, TREE_FOOT * up), lit = m.lit?.has(g.id);
      ctx.globalAlpha = (lit ? 0.9 : m.lit ? 0.08 : 0.42) * m.trees * smooth((m.age - 2.4) / 1) * q.alpha;
      ctx.lineWidth = lit ? 2.2 : 1.5;
      line(ctx, foot, q.at, { x: (foot.x + q.at.x) / 2, y: Math.max(foot.y, q.at.y) + 20 }, BEAD + 2);
    }
    for (const r of land.roots) {
      const p = own === r.bead || own === r.sprout ? spots.find((x) => x.key === r.sprout) : undefined, q = bead.get(r.bead);
      if (!p || !q) continue;
      ctx.globalAlpha = 0.95 * m.trees;
      ctx.lineWidth = 2.4;
      line(ctx, p, q.at, { x: (p.x + q.at.x) / 2, y: Math.max(p.y, q.at.y) + 26 * up }, BEAD);
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  for (const b of land.beads.values()) {
    const { at, foot, alpha } = bead.get(b.id)!;
    standing.push({ far: at.far, draw: () => {
      ctx.globalAlpha = alpha * up;
      ctx.strokeStyle = pal.ink3;
      ctx.lineWidth = Math.max(1, 1.6 * at.s);
      ctx.beginPath(); ctx.moveTo(foot.x, foot.y); ctx.lineTo(at.x, at.y); ctx.stroke();
      ctx.globalAlpha = alpha;
      drop(ctx, at, BEAD * at.s, b.ink, b.tier === "solid" ? pal.right : b.tier === "shaky" ? pal.partly : pal.ink, b.tier === "new" ? pal.ink3 : pal.ink, pal, m.picked === b.id || m.hover === b.id);
      if (b.shared) { const r = (BEAD + 3.5) * at.s; ctx.strokeStyle = pal.ink; ctx.lineWidth = 1.3 * at.s; cell(ctx, at, r, pal); ctx.stroke(); }
    } });
    spots.push({ key: b.id, x: at.x, y: at.y, r: BEAD * at.s });
    const home = land.isles[b.isles[0]], ground = home?.color == null ? pal.plain : pal.folders[home.color % FOLDER_COLORS];
    names.push({ key: b.id, lines: b.lines, x: at.x, y: at.y, off: (BEAD + 3) * at.s, side: tilt > 0.5 ? "above" : "below", font: `${m.picked === b.id ? 600 : 500} ${size(at.s, 12, 17)}px ${pal.type}`, size: size(at.s, 12, 17), ink: pal.ink,
      alpha: alpha * smooth(Math.abs(tilt - 0.5) * 8 - 0.4), halo: ground.land[b.tier === "solid" ? 2 : b.tier === "growing" ? 1 : 0], high: (b.shared ? 60 : 20) + b.ink * 20 + rank(b.id, m) });
  }
  for (const s of standing.sort((a, b) => b.far - a.far)) s.draw();
  ctx.globalAlpha = 1;

  // Names of the islands stand at their far shore.
  land.isles.forEach((i, n) => {
    const rim = i.plates[0]?.rings[0];
    if (!rim) return;
    const seen = rim.map((p) => lens.at(p.x, p.y, 11 * up)), above = i.sign.side === "above" || up > 0.5, y = above ? Math.min(...seen.map((p) => p.y)) : Math.max(...seen.map((p) => p.y)), left = Math.min(...seen.map((p) => p.x)), right = Math.max(...seen.map((p) => p.x));
    const tall = size(lens.at(i.x, i.y).s, 13, 20), lit = !m.lit || m.lit.has(i.id) || i.beads.some((b) => m.lit!.has(b));
    const face = `550 ${tall}px ${pal.type}`;
    const lines = folded(ctx, i.title, face, (right - left) * TITLE_OVERHANG);
    names.push({ key: i.id, lines, shy: lines.length > 2, x: mix(left, right, up > 0.5 ? 0.5 : i.sign.along), y, off: 7, side: above ? "above" : "below", font: face, size: tall, ink: i.color === null ? pal.ink2 : pal.folders[i.color % FOLDER_COLORS].name, alpha: arrived(n) * (lit ? 1 : 0.35) * smooth(Math.abs(up - 0.5) * 8 - 0.4), halo: pal.desk, high: 400 + rank(i.id, m) });
  });
  write(ctx, names, spots, lens, pal, m);

  const ring = m.focus && spots.find((s) => s.key === m.focus);
  if (ring) { const r = ring.r + 6; ctx.strokeStyle = pal.ink; ctx.lineWidth = 2.5; cell(ctx, ring, r, pal); ctx.stroke(); }
  return spots;
}

const TREE_FOOT = 11;
const TITLE_OVERHANG = 1.25; // a title may be this much wider than its island before it takes a second line
/** A title in as many lines as it needs to stay over its own island, three at most. */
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

/** Graph paper on the ground: it shows which way the ground lies. */
function floor(ctx: CanvasRenderingContext2D, land: Land, lens: Lens, pal: Palette): void {
  const step = lens.look.k > 0.55 ? 64 : 128, { box } = land, mx = box.w * 0.7 + 400, my = box.h * 0.7 + 400;
  const x0 = Math.floor((box.x - mx) / step) * step, x1 = box.x + box.w + mx, y0 = Math.floor((box.y - my) / step) * step, y1 = box.y + box.h + my;
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  for (let x = x0; x <= x1; x += step) { const a = lens.at(x, y0), b = lens.at(x, y1); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  for (let y = y0; y <= y1; y += step) { const a = lens.at(x0, y), b = lens.at(x1, y); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A closed outline on the ground, at a height, grown from its middle by `by`. */
function outline(ctx: CanvasRenderingContext2D, rings: readonly Point[][], lens: Lens, z: number, from: Point, by: number, dx = 0, dy = 0): void {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const q = lens.at(from.x + (p.x - from.x) * by + dx, from.y + (p.y - from.y) * by + dy, z);
      if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
    });
    ctx.closePath();
  }
}

function sea(ctx: CanvasRenderingContext2D, s: Shelf, lens: Lens, pal: Palette, here: number, names: Label[]): void {
  const g = pal.folders[s.color % FOLDER_COLORS];
  ctx.globalAlpha = here;
  ctx.fillStyle = g.wash;
  outline(ctx, s.rings, lens, 0, s, mix(0.94, 1, here));
  ctx.fill();
  ctx.strokeStyle = g.shore;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  const seen = s.rings.flat().map((p) => lens.at(p.x, p.y)), low = seen.reduce((a, b) => (b.y > a.y ? b : a), seen[0]);
  names.push({ key: `folder ${s.id}`, lines: [s.name], x: low.x, y: low.y - 26, off: 0, side: "below", font: `550 ${size(low.s, 13, 19)}px ${pal.type}`, size: size(low.s, 13, 19), ink: g.name, alpha: here, halo: g.wash, high: 420 });
}

function isle(ctx: CanvasRenderingContext2D, i: Isle, lens: Lens, pal: Palette, here: number, up: number, quiet: boolean): void {
  plates(ctx, i.plates, i.color === null ? pal.plain : pal.folders[i.color % FOLDER_COLORS], pal, lens, i, here, up, quiet);
}

const CUTS = 3; // lines on a cut edge

function plates(ctx: CanvasRenderingContext2D, list: readonly Plate[], g: Ground, pal: Palette, lens: Lens, from: Point, here: number, up: number, quiet: boolean, size = 1): void {
  if (here <= 0.01) return;
  const by = mix(0.82, 1, here) * size;
  ctx.globalAlpha = here;
  ctx.lineJoin = "round";
  for (const p of list) {
    const low = p.bottom * up * here, high = p.top * up * here;
    ctx.globalAlpha = here;
    if (high - low > 0.6) {
      ctx.fillStyle = g.edge[p.step];
      ctx.strokeStyle = g.line;
      ctx.lineWidth = 0.6;
      for (let c = 0; c < CUTS; c++) { outline(ctx, p.rings, lens, mix(low, high, c / CUTS), from, by); ctx.fill(); ctx.stroke(); }
    }
    outline(ctx, p.rings, lens, high, from, by);
    ctx.fillStyle = g.land[p.step];
    ctx.fill();
    if (quiet) { ctx.globalAlpha = here * 0.45; ctx.fillStyle = pal.desk; ctx.fill(); ctx.globalAlpha = here; }
    ctx.strokeStyle = g.line;
    ctx.lineWidth = p.step ? 0.9 : 1.2;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** From rim to rim, bent through a point. */
function line(ctx: CanvasRenderingContext2D, a: Point & { s?: number }, b: Point & { s?: number }, by: Point, gap: number): void {
  const cut = (p: Point & { s?: number }, q: Point) => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1, g = Math.min(d * 0.45, gap * (p.s ?? 1)); return { x: p.x + ((q.x - p.x) / d) * g, y: p.y + ((q.y - p.y) / d) * g }; };
  const c = { x: by.x * 2 - (a.x + b.x) / 2, y: by.y * 2 - (a.y + b.y) / 2 }, p = cut(a, c), q = cut(b, c);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.quadraticCurveTo(c.x, c.y, q.x, q.y); ctx.stroke();
}

/** Up, across and up again, as in the drawing of the tree itself. */
function bough(ctx: CanvasRenderingContext2D, a: Point, b: Point): void {
  const y = (a.y + b.y) / 2;
  const bend = Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 2;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.arcTo(a.x, y, b.x, y, bend); ctx.arcTo(b.x, y, b.x, b.y, bend); ctx.lineTo(b.x, b.y); ctx.stroke();
}

function limb(ctx: CanvasRenderingContext2D, l: Limb, a: Seen, b: Seen, pal: Palette, alpha: number): void {
  const s = (a.s + b.s) / 2;
  ctx.globalAlpha = alpha * (l.state === "bare" ? 0.6 : 1);
  ctx.strokeStyle = l.state === "grown" ? pal.ink : l.state === "open" ? pal.ink2 : pal.ink3;
  ctx.lineWidth = (l.state === "grown" ? 0.8 + l.width * 0.45 : 1.3) * s;
  ctx.setLineDash(l.state === "grown" ? [] : l.state === "open" ? [5 * s, 4 * s] : [2 * s, 5 * s]);
  bough(ctx, a, b);
  ctx.setLineDash([]);
}

function sprout(ctx: CanvasRenderingContext2D, p: Sprout, at: Seen, pal: Palette, alpha: number, m: Moment): void {
  const { skill } = p, r = (p.goal ? 13 : 8.5) * at.s, had = skill.tier === "growing" || skill.tier === "solid";
  ctx.globalAlpha = alpha;
  if (p.goal) {
    const w = r + 5 * at.s;
    ctx.strokeStyle = skill.tier === "solid" ? pal.ink : pal.ink3;
    ctx.lineWidth = 1.3;
    cell(ctx, at, w, pal);
    if (skill.tier === "solid") { ctx.fillStyle = pal.mark; ctx.fill(); }
    ctx.stroke();
  }
  drop(ctx, at, r, skill.tier === "new" ? 0 : Math.max(0.12, skill.score / 100), skill.tier === "solid" ? pal.right : skill.tier === "shaky" ? pal.partly : pal.ink, had || skill.ready || skill.tier === "shaky" ? pal.ink : pal.ink3, pal, m.picked === p.key || m.hover === p.key);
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
  /** Seen from too far away to be written over its island. */
  shy?: boolean }
interface Rect { x0: number; y0: number; x1: number; y1: number }
const wide = new Map<string, number>();

function write(ctx: CanvasRenderingContext2D, names: Label[], spots: readonly Spot[], lens: Lens, pal: Palette, m: Moment): void {
  const taken: Rect[] = [], hits = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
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
    const tall = n.lines.length * step, top = n.side === "below" ? n.y + n.off + 2 : n.y - n.off - tall - 2, box = { x0: n.x - w / 2 - 3, x1: n.x + w / 2 + 3, y0: top, y1: top + tall };
    const off = box.x1 < 0 || box.y1 < 0 || box.x0 > lens.w || box.y0 > lens.h, first = n.high >= 600;
    const fits = !off && (first || !n.shy) && !taken.some((t) => hits(t, box)) && (first || n.high >= 300 || !beads.some((b) => b.key !== n.key && hits(b, box)));
    if (fits) taken.push(box);
    const was = m.labels.get(n.key) ?? 0, now = was + ((fits ? 1 : 0) - was) * (m.dt > 1 ? 1 : fade);
    m.labels.set(n.key, now < 0.01 ? 0 : now > 0.99 ? 1 : now);
    const a = now * n.alpha;
    if (a < 0.02 || off) continue;
    ctx.globalAlpha = a;
    if (n.mark) {
      ctx.fillStyle = pal.mark;
      n.lines.forEach((t, i) => { const lw = ctx.measureText(t).width; ctx.beginPath(); ctx.roundRect(n.x - lw / 2 - 7, top + i * step + step * 0.02, lw + 14, step, step * 0.5 * pal.round); ctx.fill(); });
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
