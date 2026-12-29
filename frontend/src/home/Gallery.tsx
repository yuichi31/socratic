// The other half of home: a sculpture. At rest it is Socrates, who looks at your pointer. On a topic or a tree it turns
// into the form that belongs to it: smooth as far down as you know it, flat planes below. What stands behind it is as
// high as you know it, too.

import type { CSSProperties } from "react";
import type { Folder } from "../api";
import { backdropOf, sun } from "../sculpt/backdrop";
import { formOf, socrates, solid, solidFor } from "../sculpt/forms";
import { Sculpture } from "../sculpt/Sculpture";
import { topicTitle } from "../study/text";
import type { Opening } from "../ui/opening";
import { Rolling } from "../ui/Rolling";
import { facts, known, type Item } from "./Contents";

const FACE = -0.42; // three quarters, the way portraits look
const MIDDLE: [number, number] = [0.6, 0.51]; // to the right of it, where the label is not
const LEAST = 0.07; // something is smooth from the start
const FACE_DONE = 0.44; // Socrates always has his face
const HALF = 0.52; // and is half done when there is nothing to go by yet
const REST_SUN = 0.86;

/** The sculpture that belongs to something: trees have one of Plato's solids, topics a form of their own. */
export const sculptureOf = (x: { title: string; tree?: unknown }) => (x.tree ? solid(solidFor(x.title)) : formOf(topicTitle(x.title)));
export const shapeBehind = (x: { title: string; tree?: unknown }) => backdropOf(topicTitle(x.title), x.tree ? solidFor(x.title) : undefined);

export function Gallery({ item: x, latest, overall = HALF, folder, opening, onOpen }: {
  /** What the pointer or the keyboard is on. */
  item: Item | null;
  /** What you were last in. */
  latest: Item | null;
  /** How much is known of everything that is started, 0 to 1. */
  overall?: number;
  folder?: Folder;
  opening: Opening;
  onOpen?: (x: Item) => void;
}) {
  const said = x ?? latest, score = x ? known(x) : 0;
  return (
    <aside className="gallery" data-topic={x?.id} aria-label={x ? "At a glance" : "Where you were"} style={{ "--up": x ? score / 100 : REST_SUN } as CSSProperties}>
      <i className="sun" aria-hidden="true" style={{ clipPath: x ? shapeBehind(x) : sun }} />
      <div className="gallery-stone"><Sculpture form={x ? sculptureOf(x) : socrates()} share={x ? Math.max(LEAST, score / 100) : Math.max(FACE_DONE, overall)} looks="pointer" yaw={FACE} arrives={opening === "forming"} size={0.4} middle={MIDDLE} sun={0.9} /></div>
      {said && (
        <div className="gallery-label">
          <p className={`gallery-known${x ? "" : " none"}`} aria-hidden={!x}><Rolling value={score} /><small>%</small></p>
          <h2 key={said.id}>{said.title}</h2>
          <p key={`${said.id}-facts`} className="gallery-facts">{facts(said)}{folder && x && `, in ${folder.name}`}</p>
          <button type="button" className="btn primary" onClick={() => onOpen?.(said)}>{said === latest ? "Carry on" : "Open"}</button>
        </div>
      )}
    </aside>
  );
}

/** The name behind the sculpture while the app opens, one letter after the other. */
export const OpeningWord = () => (
  <p className="opening-word" aria-hidden="true">{[..."Socratic"].map((letter, i) => <span key={i} style={{ "--n": i } as CSSProperties}><i>{letter}</i></span>)}</p>
);
