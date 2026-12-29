// The lesson thread. Everything said is a row with its reference in the margin (refs.ts); the student's rows have a
// ground of their own. The question that is open right now is the only thing on the signal colour.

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
import { useSettings } from "../settings/SettingsContext";
import { PupilSays } from "./Pupil";
import { marginRefs } from "./refs";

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
  /** Ask about something said earlier, by its reference. */
  onAskAbout: (text: string) => void;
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
  const { settings: { look } } = useSettings(), refs = look.numbers ? marginRefs(entries) : null;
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

  const said = (e: TranscriptEntry): ReactNode => {
    if (e.role === "slide") return p.renderSlide(e, e.id === latestSlide);
    if (e.role === "aside") return <p className="say aside">{e.text}</p>;
    if (e.role === "paper") return p.renderPaper(e);
    if (e.pupil) return <PupilSays entry={e} />;
    if (e.role === "check") return p.renderCheck(e);
    if (e.role === "student") return <p className="say student" aria-label="You"><RichText text={e.text} /></p>;
    if (e.diagram) {
      return (
        <InlineDiagramCard
          title={e.diagram.title} caption={e.diagram.caption} format={e.diagram.format} source={e.diagram.source}
          slideIndex={e.diagram.slideIndex} onGoToSlide={p.onGoToSlide} onPinToBoard={p.onPinDiagram ? () => p.onPinDiagram?.(e.diagram!) : undefined}
        />
      );
    }
    const open = e.id === p.openQuestionId;
    return <TutorEntry entry={e} open={open} actions={open ? p.questionActions : undefined} />;
  };

  return (
    <div className="thread-wrap">
      <div className="thread" ref={scroller} onScroll={onScroll} tabIndex={0} role="log" aria-label="Lesson">
        <div className={look.numbers ? "thread-inner margin" : "thread-inner"} ref={content}>
          {p.opening}
          {entries.map((e) => {
            const ref = refs?.get(e.id);
            return (
              <div key={e.id} className={`entry ${e.pupil && e.role !== "paper" ? "pupil" : e.role}`} data-entry={e.id}>
                {ref && (e.text && e.role !== "check" && e.role !== "paper"
                  ? <button type="button" className="ref num" title="Ask about this" aria-label={`Ask about ${ref}`} onClick={() => p.onAskAbout(e.text)}>{ref}</button>
                  : <span className="ref num" aria-hidden="true">{ref}</span>)}
                {said(e)}
              </div>
            );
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
