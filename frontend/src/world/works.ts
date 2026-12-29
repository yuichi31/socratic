// The long sums behind a sculpture, a few tenths of a second each: its skin, how far it reaches, and the stone round it.
// Plain numbers only, so that they can be done anywhere (maker.ts).

import { type Block, breakUp, type Reach } from "./block";
import { hew } from "./boulder";
import { formOf } from "./forms";
import { stance } from "./shapes";
import { type Mesh, reachOf, skin } from "./surface";

const PIECES = 46, PIECES_SMALL = 30, PIECES_YOU = 170, FINE = 60, FINE_SMALL = 38, FINE_YOU = 96;
const ROOM = 1.08; // how wide your block is, compared with how far the figure in it reaches
/** `of`: a figure that is there already (figures.ts); without it, the shape is worked out as well. */
export type Work = { shape: string; of?: { at: Float32Array; reach: Reach } } & ({ what: "topic"; title: string; /** Seen from far away: fewer corners will do. */ small?: boolean } | { what: "you" });
export interface Worked { mesh: Mesh | null; block: Block; columns: number; rows: number }

export function work(w: Work): Worked {
  const you = w.what === "you", small = !you && w.small, form = w.of ? null : formOf(w.shape, you ? "you" : w.title);
  const mesh = form && skin(form, you ? FINE_YOU : small ? FINE_SMALL : FINE), reach = w.of?.reach ?? (small ? reachOf(form!, 48, 36) : reachOf(form!)), widest = reach.at.reduce((most, r) => Math.max(most, r), 0);
  const block = you
    ? breakUp(reach, { seed: "you", pieces: PIECES_YOU, first: stance(w.shape).face, wide: widest * ROOM, top: 1, stay: 0.12, rough: 0.05 })
    : hew(w.of?.at ?? mesh!.at, reach, w.title, small ? PIECES_SMALL : PIECES);
  return { mesh, block, columns: reach.columns, rows: reach.rows };
}
