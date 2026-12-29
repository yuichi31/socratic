// The hill as the room draws it: terraces of stone, the trails let into them in gold, a sculpture for every skill, and the
// sun behind it, as high as you have got. Which moment that is, scene.ts decides; where everything stands, grove.ts.

import type { SkillTreeData, TreeSkill } from "../api";
import { linear } from "../world/colour";
import { placed, type V3 } from "../world/gl";
import { type Built, GOLD, LIGHT, Mason, STONE } from "../world/mason";
import { overlook, scaleOf } from "../world/overlook";
import type { Place, Thing } from "../world/scene";
import { behind, EYE, type Grove, type P3, RISE, seen, type Spot, type View } from "./grove";

const S = scaleOf(EYE);
const LEAST = 0.05; // even a new skill has a first cut
const SUN = 0.52; // of the hill's radius
const DASH = 2; // steps of a trail that is still to go: one there, one not

export interface Name { id: string; x: number; y: number; far: number; /** 0 to 1 */ here: number; /** On the other side of the hill, 0 to 1. */ behind: number }
export interface Colours { top: V3; wall: V3; gold: V3; ink: V3; partly: V3 }
export interface Moment {
  tree: SkillTreeData; view: View; colours: Colours;
  /** Where it is on the page. */
  box: DOMRect;
  by: ReadonlyMap<string, TreeSkill>;
  /** What the skill in hand rests on, itself included, and how far everything else steps back. */
  rests: ReadonlySet<string> | null; dimmed: number;
  /** Where to go on. */
  here: string | null;
  /** How high the sun is, 0 to 1. */
  sun: number;
  /** How much of a terrace has come up, 0 to 1. */
  risen: (row: number) => number;
}

export const coloursOf = (): Colours => ({ top: linear("var(--hill)"), wall: linear("var(--hill-wall)"), gold: linear("var(--signal)"), ink: linear("var(--ink)"), partly: linear("var(--partly-fill)") });
export const has = (s: TreeSkill | undefined) => s?.tier === "growing" || s?.tier === "solid";
export const shareOf = (s: TreeSkill) => (s.tier === "solid" ? 1 : s.tier === "new" ? LEAST : Math.max(0.16, Math.min(0.9, s.score / 100)));
const heightNow = (m: Pick<Moment, "risen">, g: Grove, row: number) => g.terraces[row].z - (1 - m.risen(row * 0.6)) * RISE * 1.4;
const inRoom = (p: P3): V3 => [p.x * S, p.z * S, p.y * S];

/** Terraces and trails. It only has to be built again when one of them changes. */
export function build(m: Moment, g: Grove): Built {
  const mason = new Mason(), { top, wall, gold, ink, partly } = m.colours;
  g.terraces.forEach((t, row) => { if (m.risen(row * 0.6) > 0) mason.slab([0, 0], t.radius * S, (row ? heightNow(m, g, row - 1) - 4 : g.ground) * S, heightNow(m, g, row) * S, top, wall, 0, (g.terraces[row + 1]?.radius ?? 0) * S); });
  for (const l of g.limbs) {
    const from = m.by.get(l.from ?? ""), to = m.by.get(l.to), grown = has(from) && has(to), open = has(from) && !grown && l.to === m.here;
    const chosen = m.rests !== null, on = chosen && m.rests!.has(l.to) && m.rests!.has(l.from ?? "");
    if ((chosen ? !on && !grown : !grown && !open) || m.risen(g.spots.get(l.to)!.row * 0.6 + 1.6) < 0.5) continue; // the ways that are still far off show when their skill is looked at
    const wide = (grown ? 5 + l.width * 1.6 : 6) * S, colour = grown && to?.fading ? partly : grown || open ? gold : ink;
    for (const part of l.trail) {
      const path = part.path.map(inRoom);
      if (grown || part.wall) mason.line(path, wide, colour, grown ? GOLD : open ? LIGHT : STONE, chosen && !on ? 0.6 : 0);
      else for (let i = 0; i + 1 < path.length; i += DASH) mason.line(path.slice(i, i + 2), wide, colour, open ? LIGHT : STONE);
    }
  }
  return mason.done();
}

function thing(m: Moment, g: Grove, s: Spot): Thing {
  const { yaw } = m.view, c = Math.cos(yaw), n = Math.sin(yaw), skill = m.by.get(s.id)!, far = seen(s, m.view, 1, 1).far, dim = m.rests !== null && !m.rests.has(s.id), had = m.tree.skills.filter(has).length / m.tree.skills.length;
  return {
    part: s.goal ? { id: m.tree.tree_id, title: m.tree.title, tree: true, share: Math.max(LEAST, had), open: 0, mended: 0, color: null } : { id: `${m.tree.tree_id}/${s.id}`, title: skill.name, tree: false, small: true, share: shareOf(skill), open: 0, mended: 0, color: null },
    at: [(s.x * c - s.y * n) * S, heightNow(m, g, s.row) * S, (s.x * n + s.y * c) * S], size: s.size * S, yaw: 0.35 + s.angle * 0.5 - yaw, rise: m.risen(s.row * 0.6 + 2), glow: s.id === m.here ? 0.75 : 0,
    haze: Math.min(0.86, Math.max(0, Math.min(0.3, far / 2400)) + (dim ? m.dimmed : 0) + (skill.tier === "new" && !skill.ready && !s.goal ? 0.14 : 0)),
  };
}

export function hill(m: Moment, g: Grove, built: Built): Place {
  const r = g.radius * SUN * S, wide = g.radius * S;
  return {
    things: [...g.spots.values()].map((s) => thing(m, g, s)), built: { mesh: built, model: placed([0, 0, 0], 1, -m.view.yaw) }, ground: g.ground * S,
    camera: overlook({ box: { left: m.box.left + m.view.x, top: m.box.top, width: m.box.width, height: m.box.height }, k: m.view.k, eye: EYE, up: m.view.tilt, z: m.view.z }, { w: innerWidth, h: innerHeight }),
    disc: { at: [0, g.ground * S + r * (0.25 + 1.15 * m.sun) * m.risen(0), -wide * 1.04], size: r }, stage: [[0, (g.top * S) / 2, 0], wide * 1.12],
  };
}

/** Where the names go. */
export function namesOf(m: Moment, g: Grove): Name[] {
  return [...g.spots.values()].map((s) => {
    const at = seen(s, m.view, m.box.width, m.box.height), px = s.size * at.s;
    return { id: s.id, x: at.x, y: s.goal ? at.y - px * 0.86 - 10 : at.y + px * 1.02, far: at.far, here: m.risen(s.row * 0.6 + 2), behind: behind(s, m.view) };
  });
}
