import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { InlineDiagramPayload, TranscriptEntry } from "../session/transcript";
import { BrandMark, IconArrowDown, IconCheck, IconCopy, IconStop, SoundWave } from "./Icons";
import { InlineDiagramCard } from "./InlineDiagramCard";

interface Props {
  entries: TranscriptEntry[];
  thinking: boolean;
  speaking?: boolean;
  voiceLabel?: string;
  playbackRate?: number;
  onStopSpeaking?: () => void;
  onQuickPrompt?: (text: string) => void;
  onGoToSlide?: (index: number) => void;
  onPinDiagram?: (diagram: InlineDiagramPayload) => void;
  canPrompt?: boolean;
}

const QUICK_PROMPTS = [
  "Walk me through this slide",
  "Quiz me on the key concept",
  "Give me the core intuition",
];

/**
 * Running seminar conversation:
 *   - Live speaking strip with waveform & Stop control
 *   - Auto-scroll on updates + floating "Latest" jump button when scrolled up
 *   - Copyable professor turns, inline SVG/Mermaid visuals & clickable starter prompts
 */
export function TranscriptPanel({
  entries,
  thinking,
  speaking = false,
  voiceLabel = "Orus",
  playbackRate = 1.2,
  onStopSpeaking,
  onQuickPrompt,
  onGoToSlide,
  onPinDiagram,
  canPrompt = false,
}: Props) {
  const listRef = useRef<HTMLElement>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const last = entries[entries.length - 1];

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setScrolledUp(false);
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [entries.length, last?.id, last?.text, last?.interrupted, thinking]);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setScrolledUp(distanceFromBottom > 90);
  }, []);

  const jumpLatest = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);

  const copyEntry = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      /* clipboard may be denied */
    }
  };

  const formattedRate = `${playbackRate.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}×`;

  return (
    <div className="transcript-wrap">
      {speaking && (
        <div className="speaking-strip" role="status" aria-live="off">
          <div className="speaking-meta">
            <SoundWave />
            <span>
              <strong>{voiceLabel.split(" · ")[0]}</strong> speaking ·{" "}
              <span className="mono">{formattedRate}</span>
            </span>
          </div>
          {onStopSpeaking && (
            <button type="button" className="ghost small stop-speak-btn" onClick={onStopSpeaking}>
              <IconStop size={11} /> Stop
            </button>
          )}
        </div>
      )}

      <section className="transcript" ref={listRef} onScroll={handleScroll} aria-live="polite">
        {entries.length === 0 && !thinking && (
          <div className="empty-hint">
            <div className="empty-crest" aria-hidden="true">
              <BrandMark size={26} />
            </div>
            <h3>Ready when you are</h3>
            <p className="muted">
              Your professor is preparing the opening overview — hold Space to talk or type a question anytime.
            </p>
            {onQuickPrompt && (
              <div className="quick-prompts">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="ghost small quick-chip"
                    disabled={!canPrompt}
                    onClick={() => onQuickPrompt(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {entries.map((e) => (
          <div key={e.id} className={`bubble ${e.role}`}>
            <div className="bubble-head">
              <span className="who">
                {e.role === "tutor" && <span className="who-dot" aria-hidden="true" />}
                {e.role === "tutor" ? "Professor" : "You"}
              </span>
              {e.role === "tutor" && e.text && (
                <button
                  type="button"
                  className="bubble-copy"
                  aria-label="Copy professor response"
                  title="Copy response"
                  onClick={() => void copyEntry(e.id, e.text)}
                >
                  {copiedId === e.id ? <IconCheck size={12} /> : <IconCopy size={12} />}
                </button>
              )}
            </div>
            {e.diagram ? (
              <InlineDiagramCard
                title={e.diagram.title}
                caption={e.diagram.caption}
                format={e.diagram.format}
                source={e.diagram.source}
                slideIndex={e.diagram.slideIndex}
                onGoToSlide={onGoToSlide}
                onPinToBoard={onPinDiagram ? () => onPinDiagram(e.diagram!) : undefined}
              />
            ) : (
              <p>
                {e.text}
                {e.interrupted && <em className="muted"> (interrupted)</em>}
              </p>
            )}
          </div>
        ))}

        {thinking && (
          <div className="bubble tutor thinking" aria-label="Professor is thinking">
            <div className="thinking-row">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="muted small">Professor is thinking…</span>
            </div>
          </div>
        )}
      </section>

      {scrolledUp && (
        <button type="button" className="scroll-latest-btn glass-pill small" onClick={jumpLatest}>
          <IconArrowDown size={13} /> Latest
        </button>
      )}
    </div>
  );
}
