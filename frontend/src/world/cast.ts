// The sculptures themselves: what is needed to draw one is worked out here, a piece at a time so that nothing stutters.
// yours: the big one, for everything you know. The others: one for every topic and skill tree. What they are: shapes.ts.

import { chance } from "../tree/grow";
import type { Block } from "./block";
import { Carving } from "./carving";
import { dot, unit, type V3 } from "./gl";
import { loadFigure } from "./figures";
import { workOut } from "./maker";
import type { Room, Seam } from "./room";
import { figureOf, stance } from "./shapes";

export const YOU = "you";
/** What the app says about one of them. */
export interface Part {
  id: string; title: string; tree: boolean; small?: boolean;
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

/** Those of the philosopher go across the face where they do it no harm. */
const YOUR_SCARS: readonly { plane: V3; spot: V3; off: number }[] = [
  { plane: [0.75, 0.6, 0.2], off: 0.42, spot: [-0.05, 0.78, 0.2] }, { plane: [-0.45, 0.8, 0.4], off: -0.26, spot: [0.2, -0.32, 0.3] }, { plane: [0.9, -0.3, 0.3], off: 0.12, spot: [0.3, 0.42, 0.1] }, { plane: [0.2, 0.9, -0.3], off: 0.32, spot: [-0.22, 0.32, 0.2] },
];

const BESIDE: readonly (readonly [round: number, height: number, x: number, y: number, z: number])[] = [[0.95, 0.3, 0.6, 0.7, 0.2], [-0.85, -0.3, -0.5, 0.8, 0.3], [0.7, -0.45, 0.3, 0.9, -0.2], [-1.2, 0.35, 0.8, 0.5, 0.3]];

export interface Made { carving: Carving; block: Block }

/** `shape`: one of shapes.ts. */
export async function make(room: Room, key: string, p: Part, shape: string): Promise<Made> {
  const you = p.id === YOU, figure = figureOf(shape) && await loadFigure(shape, you ? "great" : "topic"), of = figure && { at: figure.mesh.at, reach: figure.reach };
  const { mesh, block, columns, rows } = await workOut(you ? { what: "you", shape, of } : { what: "topic", shape, of, title: p.title, small: p.small });
  room.addFigure(key, figure ? figure.mesh : mesh!, figure ? figure.relief : undefined);
  room.addBlock(key, block, columns, rows);
  return { block, carving: you ? new Carving(block, 2 * stance(shape).sink - 1, 2.6) : new Carving(block) }; // you are big, and stand in the floor: things fall slowly, and not far
}

/** Where it was broken: gold where a mistake was put right, dark where one is open. */
export function seams(p: Part, shape: string): Seam[] {
  const all = Array.from({ length: Math.min(4, p.mended + p.open) }, (_, i) => i < Math.min(p.mended, 4 - Math.min(1, p.open)));
  if (p.id === YOU && shape === "philosopher") return all.map((gold, i) => ({ ...YOUR_SCARS[i], gold }));
  if (p.id === YOU) return all.map((gold, i) => { // beside the face, not across it
    const [round, y, ...way] = BESIDE[i], a = stance(shape).face[0] + round, spot: V3 = [Math.sin(a) * 0.42, y, Math.cos(a) * 0.42], plane = unit(way);
    return { plane, off: dot(plane, spot), spot, gold };
  });
  return all.map((gold, i) => {
    const r = (k: number) => chance(p.title, 700 + i * 31 + k), a = (r(1) - 0.5) * 1.8, y = 0.85 - (i + r(2)) * 0.3, spot: V3 = [Math.sin(a) * 0.35, y, Math.cos(a) * 0.35], plane = unit([r(3) - 0.5, r(4) * 0.9 - 0.2, r(5) - 0.5]);
    return { plane, off: dot(plane, spot), spot, gold };
  });
}
