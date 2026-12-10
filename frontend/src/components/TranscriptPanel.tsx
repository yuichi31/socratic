import { Fragment, useCallback, useLayoutEffect, useRef, useState } from "react";
import { splitTutorTurn, type InlineDiagramPayload, type TranscriptEntry } from "../session/transcript";
import { BrandMark, IconArrowDown, IconCheck, IconCopy, IconHelp, IconStop, SoundWave } from "./Icons";
import { InlineDiagramCard } from "./InlineDiagramCard";

interface Props {
  entries: TranscriptEntry[];
  thinking: boolean;
  speaking?: boolean;
  autoNarrate?: boolean;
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
 *   - Separate bubbles & callout styling demarcating slide narration vs. Socratic questions
 */
export function TranscriptPanel({
  entries,
  thinking,
  speaking = false,
  autoNarrate = false,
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
              {autoNarrate
                ? "Your professor is preparing the opening overview — hold Space to talk or type a question anytime."
                : "Auto-narrate is off — browse slides silently, click Narrate below the slide whenever you want an explanation, or hold Space / type a question."}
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

        {entries.map((e) => {
          if (e.role === "student") {
            return (
              <div key={e.id} className="bubble student">
                <div className="bubble-head">
                  <span className="who">You</span>
                </div>
                <p>{e.text}</p>
              </div>
            );
          }

          if (e.diagram) {
            return (
              <div key={e.id} className="bubble tutor narration">
                <div className="bubble-head">
                  <div className="bubble-head-left">
                    <span className="who">
                      <span className="who-dot" aria-hidden="true" />
                      Professor
                    </span>
                    <span className="bubble-kind">Visual</span>
                  </div>
                </div>
                <InlineDiagramCard
                  title={e.diagram.title}
                  caption={e.diagram.caption}
                  format={e.diagram.format}
                  source={e.diagram.source}
                  slideIndex={e.diagram.slideIndex}
                  onGoToSlide={onGoToSlide}
                  onPinToBoard={onPinDiagram ? () => onPinDiagram(e.diagram!) : undefined}
                />
              </div>
            );
          }

          const { narration, question } = splitTutorTurn(e.text);
          const showNarration = Boolean(narration) || !question;
          const narrationCopyId = `${e.id}:narration`;
          const questionCopyId = `${e.id}:question`;
          const narrationBody = narration || e.text;

          return (
            <Fragment key={e.id}>
              {showNarration && (
                <div className="bubble tutor narration">
                  <div className="bubble-head">
                    <div className="bubble-head-left">
                      <span className="who">
                        <span className="who-dot" aria-hidden="true" />
                        Professor
                      </span>
                      <span className="bubble-kind">Narration</span>
                    </div>
                    {narrationBody && (
                      <button
                        type="button"
                        className="bubble-copy"
                        aria-label="Copy professor narration"
                        title="Copy narration"
                        onClick={() => void copyEntry(narrationCopyId, narrationBody)}
                      >
                        {copiedId === narrationCopyId ? <IconCheck size={12} /> : <IconCopy size={12} />}
                      </button>
                    )}
                  </div>
                  <p>
                    {narrationBody}
                    {e.interrupted && !question && <em className="muted"> (interrupted)</em>}
                  </p>
                </div>
              )}

              {question && (
                <div className={`bubble tutor question${showNarration ? " paired" : ""}`}>
                  <div className="bubble-head">
                    <div className="bubble-head-left">
                      <span className="who question-who">
                        <IconHelp size={12} />
                        Question
                      </span>
                      <span className="bubble-kind question-kind">Your turn</span>
                    </div>
                    <button
                      type="button"
                      className="bubble-copy"
                      aria-label="Copy professor question"
                      title="Copy question"
                      onClick={() => void copyEntry(questionCopyId, question)}
                    >
                      {copiedId === questionCopyId ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    </button>
                  </div>
                  <p className="question-text">
                    {question}
                    {e.interrupted && <em className="muted"> (interrupted)</em>}
                  </p>
                </div>
              )}
            </Fragment>
          );
        })}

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
