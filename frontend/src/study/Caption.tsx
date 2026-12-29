// Under the slide in the Slides layout: what the tutor is saying now, or the question it is waiting on.

import type { ReactNode } from "react";
import { splitSentences, splitTutorTurn, type TranscriptEntry } from "../session/transcript";
import { InkText, RichText } from "../text/RichText";
import { countWords } from "../text/words";
import { Marker } from "../ui/Marker";
import { PupilSays } from "./Pupil";
import { useMarkDelay } from "./Thread";

const SENTENCES_SHOWN = 2;
const lastSaid = (entries: readonly TranscriptEntry[]) => [...entries].reverse().find((e) => e.role !== "check" && e.role !== "aside" && !e.diagram);
/** Nobody has said anything about this slide yet: how to begin is offered here. */
export const saidNothingHere = (entries: readonly TranscriptEntry[]) => { const last = lastSaid(entries); return !last || last.role === "slide"; };

export function Caption({ entries, openQuestionId, thinking, idle, actions }: {
  entries: TranscriptEntry[];
  openQuestionId: string | null;
  thinking: boolean;
  /** Shown when nobody has said anything about this slide yet. */
  idle: ReactNode;
  actions: ReactNode;
}) {
  const last = lastSaid(entries);
  if (thinking || last?.role === "student") {
    return (
      <div className="caption">
        {last?.role === "student" && <p className="say student"><RichText text={last.text} /></p>}
        <p className="thinking" role="status" aria-label="The tutor is thinking"><i /><i /><i /></p>
      </div>
    );
  }
  if (last?.pupil && last.role === "tutor") return <div className="caption" aria-live="polite"><PupilSays key={last.id} entry={last} /></div>;
  if (last?.role === "paper") return null; // it is beside the slide
  if (!last || last.role === "slide") return <div className="caption">{idle}</div>;
  return <Saying key={last.id} entry={last} open={last.id === openQuestionId} actions={actions} />;
}

function Saying({ entry, open, actions }: { entry: TranscriptEntry; open: boolean; actions: ReactNode }) {
  const { narration, question } = splitTutorTurn(entry.text);
  const before = narration ? countWords(narration) : 0;
  const markAfter = useMarkDelay(entry.id, before, question);
  if (question) {
    return (
      <div className="caption" aria-live="polite">
        <p className="markable cap-question"><Marker on={open} wait={markAfter}><InkText id={entry.id} text={question} from={before} /></Marker></p>
        {open && actions}
      </div>
    );
  }
  // The newest sentence is read; the one before it stays a moment in grey; older ones fold away above.
  const sentences = splitSentences(narration);
  let words = 0;
  return (
    <div className="caption" aria-live="polite">
      {sentences.map((s, i) => {
        const from = words;
        words += countWords(s);
        const age = sentences.length - 1 - i;
        if (age > SENTENCES_SHOWN) return null;
        return (
          <div key={i} className={`cap-line${age === 1 ? " past" : age > 1 ? " gone" : ""}`} aria-hidden={age > 1}>
            <p><InkText id={entry.id} text={s} from={from} /></p>
          </div>
        );
      })}
    </div>
  );
}
