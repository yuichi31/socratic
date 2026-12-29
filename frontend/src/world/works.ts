// The long sums behind a sculpture, a few tenths of a second each: its skin, how far it reaches, and the stone round it.
// Plain numbers only, so that they can be done anywhere (maker.ts).

import { type Block, breakUp, type Reach } from "./block";
import { hew } from "./boulder";
import { formOf, solid, solidFor } from "./forms";
import { type Mesh, reachOf, skin } from "./surface";

const PIECES = 46, PIECES_SMALL = 30, PIECES_YOU = 170;
export type Work = { what: "topic"; title: string; tree: boolean; /** Seen from far away: fewer corners will do. */ small?: boolean } | { what: "you"; reach: Reach };
export interface Worked { mesh: Mesh | null; block: Block; columns: number; rows: number }

export function work(w: Work): Worked {
  if (w.what === "you") return { mesh: null, block: breakUp(w.reach, { seed: "you", pieces: PIECES_YOU, first: [0.1, 0.62], wide: 0.66, top: 1, stay: 0.12, rough: 0.05 }), columns: w.reach.columns, rows: w.reach.rows };
  const shape = w.tree ? solid(solidFor(w.title)) : formOf(w.title), mesh = skin(shape, w.small ? 38 : 60), reach = w.small ? reachOf(shape, 48, 36) : reachOf(shape);
  return { mesh, block: hew(mesh.at, reach, w.title, w.small ? PIECES_SMALL : PIECES), columns: reach.columns, rows: reach.rows };
}
