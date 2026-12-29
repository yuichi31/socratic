// The other half of home: a sculpture. At rest it is Socrates, who looks at your pointer. On a topic or a tree it turns
// into the form that belongs to it, cut out of its block as far as you know it, and the sun behind it stands as high.

import type { CSSProperties } from "react";
import type { Folder } from "../api";
import { formOf, socrates, solidOf } from "../sculpt/forms";
import { Sculpture } from "../sculpt/Sculpture";
import { topicTitle } from "../study/text";
import type { Opening } from "../ui/opening";
import { Rolling } from "../ui/Rolling";
import { facts, known, type Item } from "./Contents";

const FACE = -0.42; // three quarters, the way portraits look
const MIDDLE: [number, number] = [0.6, 0.51]; // to the right of it, where the label is not
const ROUGH = 0.07; // the first cuts are made when you start
const REST_SUN = 0.86;

/** The sculpture that belongs to something: trees have one of Plato's solids, topics a form of their own. */
export const sculptureOf = (x: { title: string; tree?: unknown }) => (x.tree ? solidOf(x.title) : formOf(topicTitle(x.title)));

export function Gallery({ item: x, latest, folder, opening, onOpen }: {
  /** What the pointer or the keyboard is on. */
  item: Item | null;
  /** What you were last in. */
  latest: Item | null;
  folder?: Folder;
  opening: Opening;
  onOpen: (x: Item) => void;
}) {
  const said = x ?? latest, score = x ? known(x) : 0;
  return (
    <aside className="gallery" data-topic={x?.id} aria-label={x ? "At a glance" : "Where you were"} style={{ "--up": x ? score / 100 : REST_SUN } as CSSProperties}>
      <i className="sun" aria-hidden="true" />
      <div className="gallery-stone"><Sculpture form={x ? sculptureOf(x) : socrates()} share={x ? Math.max(ROUGH, score / 100) : 1} looks="pointer" yaw={FACE} arrives={opening === "forming"} size={0.4} middle={MIDDLE} sun={0.9} /></div>
      {said && (
        <div className="gallery-label">
          <p className={`gallery-known${x ? "" : " none"}`} aria-hidden={!x}><Rolling value={score} /><small>%</small></p>
          <h2 key={said.id}>{said.title}</h2>
          <p key={`${said.id}-facts`} className="gallery-facts">{facts(said)}{folder && x && `, in ${folder.name}`}</p>
          <button type="button" className="btn primary" onClick={() => onOpen(said)}>{said === latest ? "Carry on" : "Open"}</button>
        </div>
      )}
    </aside>
  );
}
