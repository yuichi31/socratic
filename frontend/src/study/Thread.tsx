// The lesson thread. The tutor's words are set in the reading face, the student's in their ink colour; there
// are no bubbles. The question that is open right now is the only highlighted thing on the page.

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Assessment } from "../protocol";
import { IconArrowDown, IconCheck, IconCopy, IconX } from "../components/Icons";
import { InlineDiagramCard } from "../components/InlineDiagramCard";
import { splitTutorTurn, type InlineDiagramPayload, type TranscriptEntry } from "../session/transcript";
import { RichText } from "../text/RichText";

interface Props {
  entries: TranscriptEntry[];
  openQuestionId: string | null;
  thinking: boolean;
  /** Above the first entry: what happened last time, or how to begin. */
  opening?: ReactNode;
  renderSlide: (entry: TranscriptEntry, latest: boolean) => ReactNode;
  renderCheck: (entry: TranscriptEntry) => ReactNode;
  /** Hint and explain, under the open question. */
  questionActions?: ReactNode;
  onGoToSlide: (index: number) => void;
  onPinDiagram?: (diagram: InlineDiagramPayload) => void;
}

const OUTCOME: Record<Assessment, { label: string; className: string; mark: ReactNode }> = {
  correct: { label: "You got this", className: "right", mark: <IconCheck size={13} strokeWidth={2.8} /> },
  partial: { label: "Partly right", className: "partly", mark: "~" },
  incorrect: { label: "Not yet", className: "wrong", mark: <IconX size={13} strokeWidth={2.8} /> },
  no_idea: { label: "Not yet", className: "wrong", mark: <IconX size={13} strokeWidth={2.8} /> },
};

const TutorEntry = memo(function TutorEntry({ entry, open, actions }: { entry: TranscriptEntry; open: boolean; actions?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const { narration, question } = splitTutorTurn(entry.text);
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
          <RichText text={narration || entry.text} />
          {entry.interrupted && <span className="cut-off"> (you cut in here)</span>}
        </p>
      )}
      {question && (
        <p className="asked">
          {outcome && <span className={`outcome ${outcome.className}`} title={outcome.label} aria-label={outcome.label} role="img">{outcome.mark}</span>}
          <span className={open ? "highlighter" : undefined}><RichText text={question} /></span>
        </p>
      )}
      {open && actions}
      <button type="button" className="icon-btn copy" aria-label="Copy" title="Copy" onClick={() => void copy()}>
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
    </article>
  );
});

export function Thread(p: Props) {
  const { entries, thinking } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // following the newest line; released when the student scrolls up
  const [away, setAway] = useState(false);
  const last = entries[entries.length - 1];
  const latestSlide = [...entries].reverse().find((e) => e.role === "slide")?.id;

  const toEnd = useCallback((smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  useLayoutEffect(() => {
    if (pinned.current) toEnd();
  }, [entries.length, last?.text, thinking, toEnd]);

  // Slide pictures and cards change height after they are added.
  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => pinned.current && toEnd());
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [toEnd]);

  // The student's own message always brings the thread back to the end.
  useEffect(() => {
    if (last?.role !== "student") return;
    pinned.current = true;
    setAway(false);
    toEnd();
  }, [last?.id, last?.role, toEnd]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinned.current = gap < 60;
    setAway(gap > 240);
  };

  return (
    <div className="thread-wrap">
      <div className="thread" ref={scroller} onScroll={onScroll} tabIndex={0} role="log" aria-label="Lesson">
        <div className="thread-inner" ref={content}>
          {p.opening}
          {entries.map((e) => {
            if (e.role === "slide") return <div key={e.id}>{p.renderSlide(e, e.id === latestSlide)}</div>;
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
        <button type="button" className="btn compact to-end" onClick={() => { pinned.current = true; toEnd(true); }}>
          <IconArrowDown size={14} /> Latest
        </button>
      )}
    </div>
  );
}
