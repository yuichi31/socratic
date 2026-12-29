// What the flat map (paint.ts) and the garden (garden.ts) must agree on: when a plot or an idea arrives, what is looked at,
// and how much of the height shows.

import type { Grove, Isle } from "./land";
import { settle, smooth } from "./view";

export const FOLDER_COLORS = 6;
const RISE_S = 0.8; // a plot takes this long to come up
const EACH_S = 0.09;
const LAND_S = 0.35; // then its ideas land on it

/** How far a plot has come up, 0 to 1. */
export type Here = (p: Isle | Grove, n: number) => number;
export const hereAt = (age: number, trees: number): Here => (p, n) => settle((age - n * EACH_S) / RISE_S) * ("tree" in p ? smooth(trees) : 1);
/** How far an idea has come down on its plot, 0 to 1. */
export const fallen = (age: number, plot: number, nth: number) => smooth((age - plot * EACH_S - LAND_S - nth * 0.04) / 0.7);

/** How much height shows: none from straight above. */
export const upright = (tilt: number) => smooth(tilt * 1.6);
export const isLit = (m: { lit: ReadonlySet<string> | null }, p: Isle | Grove) => !m.lit || m.lit.has(p.id) || ("beads" in p ? p.beads.some((b) => m.lit!.has(b)) : p.sprouts.some((s) => m.lit!.has(s.key)));
