import { useLayoutEffect, useRef } from "react";
import type { TranscriptEntry } from "../session/useTutorSession";

interface Props {
  entries: TranscriptEntry[];
  thinking: boolean;
}

/** Running conversation. An interrupted tutor turn shows only what was heard. */
export function TranscriptPanel({ entries, thinking }: Props) {
  const listRef = useRef<HTMLElement>(null);
  const last = entries[entries.length - 1];

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [entries.length, last?.id, last?.text, last?.interrupted, thinking]);

  return (
    <section className="transcript" ref={listRef} aria-live="polite">
      {entries.length === 0 && !thinking && (
        <p className="muted empty-hint">
          Your professor is preparing the opening overview, or type / turn on your mic anytime to ask a question.
        </p>
      )}
      {entries.map((e) => (
        <div key={e.id} className={`bubble ${e.role}`}>
          <span className="who">{e.role === "tutor" ? "Professor" : "You"}</span>
          <p>
            {e.text}
            {e.interrupted && <em className="muted"> (interrupted)</em>}
          </p>
        </div>
      ))}
      {thinking && (
        <div className="bubble tutor thinking" aria-label="Professor is thinking">
          <span className="typing-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
    </section>
  );
}
