import { useEffect, useRef } from "react";
import type { TranscriptEntry } from "../session/useTutorSession";

interface Props {
  entries: TranscriptEntry[];
  thinking: boolean;
}

/** Running conversation. An interrupted tutor turn shows only what was heard. */
export function TranscriptPanel({ entries, thinking }: Props) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: an effect must not return scrollIntoView's result (newer
    // browsers return a value, which React would try to call as a cleanup).
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries.length, thinking]);

  return (
    <section className="transcript" aria-live="polite">
      {entries.length === 0 && (
        <p className="muted">Turn on the mic or type below to start. Speak over the tutor any time to interrupt.</p>
      )}
      {entries.map((e) => (
        <div key={e.id} className={`bubble ${e.role}`}>
          <span className="who">{e.role === "tutor" ? "Tutor" : "You"}</span>
          <p>
            {e.text}
            {e.interrupted && <em className="muted"> (interrupted)</em>}
          </p>
        </div>
      ))}
      {thinking && <div className="bubble tutor thinking">…</div>}
      <div ref={end} />
    </section>
  );
}
