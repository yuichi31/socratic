// A sculpture with the flat shape behind it: one of them on home, in a lesson, while a lecture is drawn, at the end.

import type { CSSProperties } from "react";
import { topicTitle } from "../study/text";
import { backdropOf, sun } from "./backdrop";
import { formOf, socrates, solid, solidFor, SOLIDS } from "./forms";
import { Sculpture, type SculptureProps } from "./Sculpture";

/** Whose sculpture it is: a topic's, a skill tree's (one of Plato's solids), or, for null, Socrates'. */
export type Whose = { title: string; tree?: unknown } | null;
const LEAST = 0.07; // something is smooth from the start

export const sculptureOf = (x: Whose) => (!x ? socrates() : x.tree ? solid(solidFor(topicTitle(x.title))) : formOf(topicTitle(x.title)));
const shapeBehind = (x: Whose) => (!x ? sun : backdropOf(topicTitle(x.title), x.tree ? solidFor(topicTitle(x.title)) : undefined));

export function Pedestal({ of, solid: nth, share, up = share, className = "", ...rest }: Omit<SculptureProps, "form" | "share" | "className"> & {
  of: Whose;
  /** Not its own form but one of Plato's solids, by number. */
  solid?: number;
  /** How much of it is known, 0 to 1. */
  share: number;
  /** How high the shape stands, 0 to 1. */
  up?: number;
  className?: string;
}) {
  return (
    <div className={`pedestal ${className}`} style={{ "--up": up } as CSSProperties} aria-hidden="true">
      <i className="sun" style={{ clipPath: nth === undefined ? shapeBehind(of) : backdropOf("", nth % SOLIDS) }} />
      <Sculpture form={nth === undefined ? sculptureOf(of) : solid(nth)} share={Math.max(LEAST, share)} sun={0.9} {...rest} />
    </div>
  );
}
