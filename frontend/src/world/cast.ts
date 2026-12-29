// The sculptures themselves: what is needed to draw one is worked out here, a piece at a time so that nothing stutters.
// yours: the big bust, for everything you know. The others: one for every topic and skill tree.

import { chance } from "../tree/grow";
import { type Block, breakUp } from "./block";
import { hew } from "./boulder";
import { loadBust } from "./bust";
import { Carving } from "./carving";
import { formOf, solid, solidFor } from "./forms";
import { dot, unit, type V3 } from "./gl";
import type { Room, Seam } from "./room";
import { reachOf, skin } from "./surface";

export const YOU = "you";
export const YOUR_SINK = 0.185; // so much of its height is under the floor
/** What the app says about one of them. */
export interface Part {
  id: string; title: string; tree: boolean;
  /** How much of it is known, 0 to 1. */
  share: number;
  /** Mistakes that are still open, and those that were put right. */
  open: number; mended: number;
  /** Of its folder. */
  color: number | null;
}

/** Marbles, by the colour of the folder: grey-blue Bardiglio, yellow from Siena, green, rose from Portugal, violet breccia, red from Verona; and white. */
const MARBLES: readonly V3[] = [[0.56, 0.65, 0.82], [0.98, 0.76, 0.42], [0.6, 0.78, 0.62], [0.98, 0.72, 0.68], [0.76, 0.67, 0.88], [0.86, 0.5, 0.38]];
export const WHITE: V3 = [1, 1, 1];
export const marble = (color: number | null): V3 => (color === null ? WHITE : MARBLES[color % MARBLES.length]);

const PIECES = 46, PIECES_YOU = 170;
const YOUR_SCARS: readonly { plane: V3; spot: V3; off: number }[] = [
  { plane: [0.75, 0.6, 0.2], off: 0.42, spot: [-0.05, 0.78, 0.2] }, { plane: [-0.35, 0.8, 0.5], off: 0.02, spot: [0.12, -0.05, 0.25] }, { plane: [0.9, -0.3, 0.3], off: 0.12, spot: [0.3, 0.42, 0.1] }, { plane: [0.2, 0.9, -0.3], off: 0.32, spot: [-0.22, 0.32, 0.2] },
];

export interface Made { carving: Carving; block: Block }

export async function makeYou(room: Room): Promise<Made> {
  const { mesh, reach, relief } = await loadBust();
  room.addFigure(YOU, mesh, relief);
  await breath();
  const block = breakUp(reach, { seed: YOU, pieces: PIECES_YOU, first: [0.1, 0.62], wide: 0.66, top: 1, stay: 0.12, rough: 0.05 });
  room.addBlock(YOU, block, reach.columns, reach.rows);
  return { block, carving: new Carving(block, 2 * YOUR_SINK - 1, 2.6) }; // it is big and stands deep in the floor: things fall slowly, and not far
}

export async function make(room: Room, p: Part): Promise<Made> {
  const shape = p.tree ? solid(solidFor(p.title)) : formOf(p.title), mesh = skin(shape);
  await breath();
  const reach = reachOf(shape);
  room.addFigure(p.id, mesh);
  await breath();
  const block = hew(mesh.at, reach, p.title, PIECES);
  room.addBlock(p.id, block, reach.columns, reach.rows);
  return { block, carving: new Carving(block) };
}
const breath = () => new Promise<void>((done) => setTimeout(done, 0));

/** Where it was broken: gold where a mistake was put right, dark where one is open. */
export function seams(p: Part): Seam[] {
  const all = Array.from({ length: Math.min(4, p.mended + p.open) }, (_, i) => i < Math.min(p.mended, 4 - Math.min(1, p.open)));
  if (p.id === YOU) return all.map((gold, i) => ({ ...YOUR_SCARS[i], gold }));
  return all.map((gold, i) => {
    const r = (k: number) => chance(p.title, 700 + i * 31 + k), a = (r(1) - 0.5) * 1.8, y = 0.85 - (i + r(2)) * 0.3, spot: V3 = [Math.sin(a) * 0.35, y, Math.cos(a) * 0.35], plane = unit([r(3) - 0.5, r(4) * 0.9 - 0.2, r(5) - 0.5]);
    return { plane, off: dot(plane, spot), spot, gold };
  });
}
