// The garden as the room draws it: round plinths on a polished floor with a sculpture on each, the ideas round it as small
// blocks filled as far as they are known, gold lines between plots that share ideas, and the sun, as high as what you
// know. From straight above it gives way to the flat map (paint.ts). Which moment, scene.ts decides.

import { linear } from "../world/colour";
import { placed, type V3 } from "../world/gl";
import { type Built, GOLD, Mason } from "../world/mason";
import { overlook, scaleOf } from "../world/overlook";
import type { Part, Place } from "../world/scene";
import { BEAD, STATUE, TOP, type Grove, type Isle, type Land } from "./land";
import { fallen, FOLDER_COLORS, type Here, isLit } from "./moment";
import { elevation, type Look, settle } from "./view";

const LEAST = 0.05; // of a sculpture that shows from the start
const BACK = 0.62; // how far what is not looked at steps back
const FALL = 90; // ideas come down on their plot from so high
interface Pair { top: V3; wall: V3 }
export interface Stones { plain: Pair; folders: Pair[]; gold: V3; paper: V3; ink: V3; right: V3; partly: V3 }

export function stonesOf(): Stones {
  const pair = (hue: string, pct: number): Pair => ({ top: linear(`color-mix(in oklab, ${hue} ${pct}%, var(--hill))`), wall: linear(`color-mix(in oklab, ${hue} ${pct * 1.4}%, var(--hill-wall))`) });
  return { plain: pair("var(--ink)", 0), folders: Array.from({ length: FOLDER_COLORS }, (_, i) => pair(`var(--folder-${i})`, 26)), gold: linear("var(--signal)"), paper: linear("var(--paper)"), ink: linear("var(--ink)"), right: linear("var(--right-fill)"), partly: linear("var(--partly-fill)") };
}

export interface Moment { land: Land; look: Look; eye: number; box: DOMRect; stones: Stones; here: Here; lit: ReadonlySet<string> | null; pulled: ReadonlyMap<string, { x: number; y: number; z: number }>; age: number; trees: number; /** What the room knows of a topic already. */ part: (id: string) => Part | undefined }

/** Everything but the sculptures. */
export function build(m: Moment): Built {
  const { land, stones } = m, mason = new Mason(), S = scaleOf(m.eye), all: (Isle | Grove)[] = [...land.isles, ...land.groves], quiet = (id: string) => (m.lit && !m.lit.has(id) ? BACK : 0);
  all.forEach((p, n) => {
    const here = m.here(p, n), { top, wall } = p.color === null ? stones.plain : stones.folders[p.color % FOLDER_COLORS];
    if (here > 0.01) mason.slab([p.x * S, p.y * S], p.r * S * (0.7 + 0.3 * here), 0, TOP * S * here, top, wall, isLit(m, p) ? 0 : 0.45);
  });
  for (const t of land.ties) { // on the ground, from plot to plot
    const [a, b] = [all[t.a], all[t.b]], here = a && b ? Math.min(m.here(a, t.a), m.here(b, t.b)) : 0;
    if (here > 0.6) mason.line([a, b].map((p): V3 => [p.x * S, 0, p.y * S]), Math.min(9, 2.5 + t.count * 1.5) * S, stones.gold, GOLD, m.lit && !(m.lit.has(a.id) || m.lit.has(b.id)) ? BACK : 0.12);
  }
  const block = (x: number, y: number, z: number, tier: string, full: number, haze: number) => mason.cube([x * S, (TOP + BEAD * 0.92) * S + z * S, y * S], BEAD * 0.92 * S, 0, tier === "solid" ? 1 : full, stones.paper, tier === "solid" ? stones.right : tier === "shaky" ? stones.partly : stones.ink, haze);
  for (const b of land.beads.values()) {
    const n = b.isles[0], k = land.isles[n].beads.indexOf(b.id), fall = fallen(m.age, n, k), pull = m.pulled.get(b.id);
    if (fall > 0) block(b.x + (pull?.x ?? 0), b.y + (pull?.y ?? 0), (pull?.z ?? 0) + (1 - fall) * FALL, b.tier, b.ink, Math.max(quiet(b.id), 1 - fall));
  }
  if (m.trees > 0.5) for (const g of land.groves) for (const p of g.sprouts) if (!p.goal) block(p.x, p.y, 0, p.skill.tier, p.skill.tier === "new" ? 0 : Math.max(0.12, p.skill.score / 100), m.lit && !m.lit.has(p.key) && !m.lit.has(g.id) ? BACK : 0);
  return mason.done();
}

export function garden(m: Moment, built: Built): Place {
  const { land, look } = m, S = scaleOf(m.eye), c = Math.cos(look.yaw), n = Math.sin(look.yaw), turned = (x: number, y: number): [number, number] => [((x - look.x) * c - (y - look.y) * n) * S, ((x - look.x) * n + (y - look.y) * c) * S];
  const [ox, oz] = turned(0, 0), all: (Isle | Grove)[] = [...land.isles, ...land.groves], middle = turned(land.box.x + land.box.w / 2, land.box.y + land.box.h / 2), wide = (Math.hypot(land.box.w, land.box.h) / 2) * S, r = Math.min(wide * 0.36, 3.2);
  const back = Math.min(...all.map((p) => turned(p.x, p.y)[1] - p.r * S), 0) - 0.2; // the sun stands just behind the last plot
  return {
    things: all.map((p, i) => {
      const [x, z] = turned(p.x, p.y), tree = "tree" in p, title = tree ? p.tree.title : p.title, rise = m.here(p, i), { share, ...known } = m.part(p.id) ?? { id: p.id, title, tree, open: 0, mended: 0, color: p.color, share: 0 };
      return { part: { ...known, color: p.color, share: share || Math.max(LEAST, p.known) }, at: [x, TOP * S * rise, z] as V3, size: STATUE * S, yaw: 0.35 + i * 1.7 - look.yaw, haze: isLit(m, p) ? 0 : 0.55, glow: 0, rise };
    }),
    built: { mesh: built, model: placed([ox, 0, oz], 1, -look.yaw) }, camera: overlook({ box: m.box, k: look.k, eye: m.eye, up: elevation(look.tilt) }, { w: innerWidth, h: innerHeight }),
    disc: { at: [middle[0], r * (0.2 + 0.8 * land.known) * settle(m.age / 1.6), back], size: r }, ground: 0, stage: [[middle[0], 0, middle[1]], wide * 1.1],
  };
}
