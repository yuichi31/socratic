// The other half of home: a sculpture. At rest it is Socrates, who looks at your pointer. On a topic or a tree it turns
// into the form that belongs to it: smooth as far down as you know it, flat planes below. What stands behind it is as
// high as you know it, too.

import type { CSSProperties, ReactNode } from "react";
import type { Folder } from "../api";
import { Pedestal, type Whose } from "../sculpt/Pedestal";
import type { Opening } from "../ui/opening";
import { Rolling } from "../ui/Rolling";
import { facts, known, type Item } from "./Contents";
import type { Step } from "./next";

const FACE = -0.42; // three quarters, the way portraits look
const MIDDLE: [number, number] = [0.6, 0.51]; // to the right of it, where the label is not
const FACE_DONE = 0.44; // Socrates always has his face
const HALF = 0.52; // and is half done when there is nothing to go by yet
const REST_UP = 0.86;

/** The half of a screen where a sculpture stands, with something written at its foot. */
export function Gallery({ of = null, share = HALF, up, arrives, topicId, label, children }: {
  of?: Whose; share?: number; up?: number; arrives?: boolean; topicId?: string; label?: string; children?: ReactNode;
}) {
  return (
    <aside className="gallery" data-topic={topicId} {...(label ? { "aria-label": label } : { "aria-hidden": !children })}>
      <Pedestal of={of} share={of ? share : Math.max(FACE_DONE, share)} up={up ?? (of ? share : REST_UP)} looks="pointer" yaw={FACE} arrives={arrives} size={0.4} middle={MIDDLE} />
      {children && <div className="gallery-label">{children}</div>}
    </aside>
  );
}

export function TopicGallery({ item: x, steps: [step, other], overall, folder, opening, onOpen, onStep }: {
  /** What the pointer or the keyboard is on. */
  item: Item | null;
  /** What to do now, and the other thing to do. */
  steps: readonly Step[];
  /** How much is known of everything that is started, 0 to 1. */
  overall?: number;
  folder?: Folder;
  opening: Opening;
  onOpen: (x: Item) => void;
  onStep: (step: Step) => void;
}) {
  const score = x ? known(x) : 0;
  return (
    <Gallery of={x} share={x ? score / 100 : overall} arrives={opening === "forming"} topicId={x?.id} label={x ? "At a glance" : "What to do now"}>
      {x ? (
        <>
          <p className="big-number"><Rolling value={score} /><small>%</small></p>
          <h2 key={x.id}>{x.title}</h2>
          <p key={`${x.id}-facts`} className="gallery-facts">{facts(x)}{folder && `, in ${folder.name}`}</p>
          <button type="button" className="btn primary" onClick={() => onOpen(x)}>Open</button>
        </>
      ) : step && (
        <>
          <h2 key={step.title}>{step.title}</h2>
          <p key={`${step.title}-why`} className="gallery-facts">{step.why}</p>
          <button type="button" className="btn primary" onClick={() => onStep(step)}>{step.act}</button>
          {other && <button type="button" className="link" onClick={() => onStep(other)}>Or {other.or}</button>}
        </>
      )}
    </Gallery>
  );
}

/** The name behind the sculpture while the app opens, one letter after the other. */
export const OpeningWord = () => (
  <p className="opening-word" aria-hidden="true">{[..."Socratic"].map((letter, i) => <span key={i} style={{ "--n": i } as CSSProperties}><i>{letter}</i></span>)}</p>
);
