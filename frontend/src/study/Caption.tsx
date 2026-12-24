// Under the slide in the Slides layout: what the tutor is saying now, or the question it is waiting on.

import type { ReactNode } from "react";
import { splitSentences, splitTutorTurn, type TranscriptEntry } from "../session/transcript";
import { RichText } from "../text/RichText";

const SENTENCES_SHOWN = 2;

export function Caption({ entries, openQuestionId, thinking, idle, actions }: {
  entries: TranscriptEntry[];
  openQuestionId: string | null;
  thinking: boolean;
  /** Shown when nobody has said anything about this slide yet. */
  idle: ReactNode;
  actions: ReactNode;
}) {
  const last = [...entries].reverse().find((e) => e.role !== "check" && !e.diagram);
  if (thinking || last?.role === "student") {
    return (
      <div className="caption">
        {last?.role === "student" && <p className="say student"><RichText text={last.text} /></p>}
        <p className="thinking" role="status" aria-label="The tutor is thinking"><i /><i /><i /></p>
      </div>
    );
  }
  if (!last || last.role === "slide") return <div className="caption">{idle}</div>;
  const { narration, question } = splitTutorTurn(last.text);
  const open = last.id === openQuestionId;
  const recent = splitSentences(narration).slice(-SENTENCES_SHOWN).join(" ");
  return (
    <div className="caption" aria-live="polite">
      {recent && !question && <p><RichText text={recent} /></p>}
      {question && <p><span className={open ? "highlighter" : undefined}><RichText text={question} /></span></p>}
      {open && actions}
    </div>
  );
}
