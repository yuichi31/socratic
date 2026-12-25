// The lesson thread. The tutor's words are set in the reading face, the student's in their ink colour; there
// are no bubbles. The question that is open right now is the only highlighted thing on the page.

import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Assessment } from "../protocol";
import { IconArrowDown, IconCheck, IconCopy } from "../components/Icons";
import { InlineDiagramCard } from "../components/InlineDiagramCard";
import { splitTutorTurn, type InlineDiagramPayload, type TranscriptEntry } from "../session/transcript";
import { PenMark } from "../components/PenMarks";
import { InkText, RichText } from "../text/RichText";
import { countWords, delays, wordsShown } from "../text/words";
import { Leaving } from "../ui/Leaving";
import { Marker } from "../ui/Marker";
import { useFollowEnd } from "../ui/motion";
import { PupilSays } from "./Pupil";

interface Props {
  entries: TranscriptEntry[];
  openQuestionId: string | null;
  thinking: boolean;
  /** Above the first entry: what happened last time, or how to begin. */
  opening?: ReactNode;
  renderSlide: (entry: TranscriptEntry, latest: boolean) => ReactNode;
  renderCheck: (entry: TranscriptEntry) => ReactNode;
  renderPaper: (entry: TranscriptEntry) => ReactNode;
  /** Hint and explain, under the open question. */
  questionActions?: ReactNode;
  onGoToSlide: (index: number) => void;
  onPinDiagram?: (diagram: InlineDiagramPayload) => void;
}

const OUTCOME: Record<Assessment, { label: string; className: string; mark: ReactNode }> = {
  correct: { label: "You got this", className: "right", mark: <PenMark kind="tick" /> },
  partial: { label: "Partly right", className: "partly", mark: <PenMark kind="nearly" /> },
  incorrect: { label: "Not yet", className: "wrong", mark: <PenMark kind="cross" /> },
  no_idea: { label: "Not yet", className: "wrong", mark: <PenMark kind="cross" /> },
};

const TutorEntry = memo(function TutorEntry({ entry, open, actions }: { entry: TranscriptEntry; open: boolean; actions?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const { narration, question } = splitTutorTurn(entry.text);
  const before = narration ? countWords(narration) : 0;
  const markAfter = useMarkDelay(entry.id, before, question);
  const outcome = entry.outcome ? OUTCOME[entry.outcome] : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(entry.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <article className="say tutor" aria-label="Tutor">
      {(narration || !question) && (
        <p>
          <InkText id={entry.id} text={narration || entry.text} />
          {entry.interrupted && <span className="cut-off"> (you cut in here)</span>}
        </p>
      )}
      {question && (
        <p className="asked markable">
          {outcome && <span className={`outcome ${outcome.className}`} title={outcome.label} aria-label={outcome.label} role="img">{outcome.mark}</span>}
          <Marker on={open} wait={markAfter}><InkText id={entry.id} text={question} from={before} /></Marker>
        </p>
      )}
      {open && actions}
      <button type="button" className="icon-btn copy" aria-label="Copy" title="Copy" onClick={() => void copy()}>
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
    </article>
  );
});

/** The highlighter follows the words: it starts once most of a new question is there. */
export function useMarkDelay(id: string, before: number, question: string | null): number {
  const decided = useRef<number | null>(null);
  if (question && decided.current === null) {
    const total = before + countWords(question);
    const seen = wordsShown(id);
    decided.current = seen >= total ? -1 : Math.max(0, ...delays(total, seen).values()) * 0.7 + 240;
  }
  return decided.current ?? 0;
}

export function Thread(p: Props) {
  const { entries, thinking } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // following the newest line; released when the student scrolls up
  const [away, setAway] = useState(false);
  const last = entries[entries.length - 1];
  const latestSlide = [...entries].reverse().find((e) => e.role === "slide")?.id;

  const { toEnd, byStudent } = useFollowEnd(scroller);
  const arrived = useRef(false);

  useLayoutEffect(() => {
    if (pinned.current) toEnd(arrived.current);
    arrived.current = true;
  }, [entries.length, last?.text, thinking, toEnd]);

  // Slide pictures and cards change height after they are added.
  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => pinned.current && toEnd(arrived.current));
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [toEnd]);

  // The student's own message always brings the thread back to the end.
  useEffect(() => {
    if (last?.role !== "student") return;
    pinned.current = true;
    setAway(false);
    toEnd(true);
  }, [last?.id, last?.role, toEnd]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap < 60) pinned.current = true;
    else if (byStudent()) pinned.current = false; // only a hand lets go; growing text doesn't
    setAway(!pinned.current && gap > 240);
  };

  return (
    <div className="thread-wrap">
      <div className="thread" ref={scroller} onScroll={onScroll} tabIndex={0} role="log" aria-label="Lesson">
        <div className="thread-inner" ref={content}>
          {p.opening}
          {entries.map((e) => {
            if (e.role === "slide") return <div key={e.id}>{p.renderSlide(e, e.id === latestSlide)}</div>;
            if (e.role === "aside") return <p key={e.id} className="say aside">{e.text}</p>;
            if (e.role === "paper") return <div key={e.id} className="card-row">{p.renderPaper(e)}</div>;
            if (e.pupil) return <PupilSays key={e.id} entry={e} />;
            if (e.role === "check") return <div key={e.id} className="card-row">{p.renderCheck(e)}</div>;
            if (e.role === "student") return <p key={e.id} className="say student" aria-label="You"><RichText text={e.text} /></p>;
            if (e.diagram) {
              return (
                <InlineDiagramCard
                  key={e.id} title={e.diagram.title} caption={e.diagram.caption} format={e.diagram.format} source={e.diagram.source}
                  slideIndex={e.diagram.slideIndex} onGoToSlide={p.onGoToSlide}
                  onPinToBoard={p.onPinDiagram ? () => p.onPinDiagram?.(e.diagram!) : undefined}
                />
              );
            }
            const open = e.id === p.openQuestionId;
            return <TutorEntry key={e.id} entry={e} open={open} actions={open ? p.questionActions : undefined} />;
          })}
          {thinking && <p className="thinking" role="status" aria-label="The tutor is thinking"><i /><i /><i /></p>}
        </div>
      </div>
      {away && (
        <Leaving className="to-end">
          <button type="button" className="btn compact" onClick={() => { pinned.current = true; setAway(false); toEnd(true); }}>
            <IconArrowDown size={14} /> Latest
          </button>
        </Leaving>
      )}
    </div>
  );
}
