import { useEffect, useRef, useState, type PointerEvent } from "react";
import { api, type Chapter } from "../api";
import type { SlideAnnotation } from "../protocol";
import {
  IconChevronLeft,
  IconChevronRight,
  IconFilmstrip,
  IconMaximize,
  IconMinimize,
  IconPen,
  IconSparkles,
} from "./Icons";
import { SlideAnnotator } from "./SlideAnnotator";

interface Props {
  projectId: string;
  index: number;
  total: number;
  chapters?: Chapter[];
  professorAnnotations?: SlideAnnotation[];
  annotating?: boolean;
  boardOpen?: boolean;
  filmstripOpen?: boolean;
  focusMode?: boolean;
  autoFlipCountdown?: number | null;
  onCancelAutoFlip?: () => void;
  onAdvanceNow?: () => void;
  onNavigate: (index: number) => void;
  onNarrate?: () => void;
  onToggleAnnotate?: () => void;
  onSendAnnotation?: (png: Blob, summary?: string) => Promise<void> | void;
  onClearProfessorAnnotations?: () => void;
  onToggleFilmstrip?: () => void;
  onToggleFocus?: () => void;
}

/**
 * Keynote-grade slide stage with directional flip animations, edge hover chevrons,
 * interactive chapter-aware scrubber, collapsible filmstrip drawer, and Zoom slide ink overlay.
 */
export function SlideViewer({
  projectId,
  index,
  total,
  chapters = [],
  professorAnnotations = [],
  annotating = false,
  boardOpen = false,
  filmstripOpen = false,
  focusMode = false,
  autoFlipCountdown = null,
  onCancelAutoFlip,
  onAdvanceNow,
  onNavigate,
  onNarrate,
  onToggleAnnotate,
  onSendAnnotation,
  onClearProfessorAnnotations,
  onToggleFilmstrip,
  onToggleFocus,
}: Props) {
  const imgRef = useRef<HTMLImageElement>(null);
  const prevIndexRef = useRef(index);
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const [draggingScrubber, setDraggingScrubber] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ idx: number; pct: number } | null>(null);

  const dir = index >= prevIndexRef.current ? "next" : "prev";
  useEffect(() => {
    prevIndexRef.current = index;
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (boardOpen) return;
      const t = e.target as HTMLElement | null;
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        t?.isContentEditable
      ) {
        return;
      }
      if (e.key === "ArrowRight") onNavigate(index + 1);
      if (e.key === "ArrowLeft") onNavigate(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, boardOpen, onNavigate]);

  // Preload adjacent slide PNGs for 0 ms perceived flip latency.
  useEffect(() => {
    if (total <= 1) return;
    if (index + 1 < total) {
      const nextImg = new Image();
      nextImg.src = api.slideUrl(projectId, index + 1);
    }
    if (index - 1 >= 0) {
      const prevImg = new Image();
      prevImg.src = api.slideUrl(projectId, index - 1);
    }
  }, [projectId, index, total]);

  // Keep active filmstrip thumbnail centered cleanly.
  useEffect(() => {
    if (!filmstripOpen) return;
    thumbRefs.current[index]?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [filmstripOpen, index]);

  const ratioFromClientX = (clientX: number): { idx: number; pct: number } | null => {
    const bar = scrubberRef.current;
    if (!bar || total <= 0) return null;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const clamped = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const target = Math.min(total - 1, Math.floor(clamped * total));
    return { idx: target, pct: clamped * 100 };
  };

  const onScrubDown = (e: PointerEvent<HTMLDivElement>) => {
    if (total <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingScrubber(true);
    const info = ratioFromClientX(e.clientX);
    if (info) {
      setHoverInfo(info);
      if (info.idx !== index) onNavigate(info.idx);
    }
  };

  const onScrubMove = (e: PointerEvent<HTMLDivElement>) => {
    const info = ratioFromClientX(e.clientX);
    if (!info) return;
    setHoverInfo(info);
    if (draggingScrubber && info.idx !== index) onNavigate(info.idx);
  };

  const pct = total > 0 ? ((index + 1) / total) * 100 : 0;
  const hoverChapter =
    hoverInfo != null
      ? chapters.find((c) => hoverInfo.idx >= c.slide_range[0] && hoverInfo.idx <= c.slide_range[1])
      : undefined;

  return (
    <section className="slide-viewer">
      <div className="slide-frame">
        {total > 0 ? (
          <>
            <img
              ref={imgRef}
              key={`${projectId}:${index}`}
              className={`slide-img dir-${dir}`}
              src={api.slideUrl(projectId, index)}
              alt={`Slide ${index + 1}`}
            />
            {!annotating && total > 1 && (
              <>
                <button
                  type="button"
                  className="stage-arrow prev"
                  onClick={() => onNavigate(index - 1)}
                  disabled={index <= 0}
                  aria-label="Previous slide"
                >
                  <IconChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  className="stage-arrow next"
                  onClick={() => onNavigate(index + 1)}
                  disabled={index >= total - 1}
                  aria-label="Next slide"
                >
                  <IconChevronRight size={18} />
                </button>
              </>
            )}
            {onSendAnnotation && onToggleAnnotate && (
              <SlideAnnotator
                active={annotating}
                slideIndex={index}
                imgRef={imgRef}
                professorAnnotations={professorAnnotations}
                onClearProfessorAnnotations={onClearProfessorAnnotations}
                onSend={onSendAnnotation}
                onClose={onToggleAnnotate}
              />
            )}
            {autoFlipCountdown !== null && index < total - 1 && (
              <div className="autoflip-pill glass-pill" role="status" aria-live="polite">
                <span>Next slide in {autoFlipCountdown}s</span>
                {onAdvanceNow && (
                  <button type="button" className="autoflip-btn" onClick={onAdvanceNow}>
                    Next now
                  </button>
                )}
                {onCancelAutoFlip && (
                  <button type="button" className="autoflip-btn" onClick={onCancelAutoFlip}>
                    Pause
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="muted">This deck has no slides.</p>
        )}
      </div>

      {filmstripOpen && total > 1 && (
        <div className="filmstrip glass-surface" role="region" aria-label="Slide filmstrip">
          {Array.from({ length: total }, (_, i) => (
            <button
              key={i}
              ref={(el) => {
                thumbRefs.current[i] = el;
              }}
              type="button"
              className={i === index ? "filmstrip-thumb active" : "filmstrip-thumb"}
              onClick={() => onNavigate(i)}
              aria-label={`Jump to slide ${i + 1}`}
              aria-current={i === index ? "page" : undefined}
            >
              <img src={api.slideUrl(projectId, i)} alt="" loading="lazy" />
              <span className="filmstrip-num mono">{i + 1}</span>
            </button>
          ))}
        </div>
      )}

      {total > 0 && (
        <div
          ref={scrubberRef}
          className="slide-scrubber"
          role="slider"
          aria-label="Slide timeline"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={index + 1}
          tabIndex={0}
          onPointerDown={onScrubDown}
          onPointerMove={onScrubMove}
          onPointerUp={() => setDraggingScrubber(false)}
          onPointerCancel={() => setDraggingScrubber(false)}
          onPointerLeave={() => {
            if (!draggingScrubber) setHoverInfo(null);
          }}
        >
          {hoverInfo && (
            <div className="scrubber-tip" style={{ left: `${hoverInfo.pct}%` }}>
              <span className="mono">Slide {hoverInfo.idx + 1}</span>
              {hoverChapter && <span className="scrubber-ch"> · {hoverChapter.title}</span>}
            </div>
          )}
          <div className="slide-progress">
            <div className="slide-progress-fill" style={{ width: `${pct}%` }} />
            {total > 1 &&
              chapters.map((c) => {
                const start = c.slide_range[0];
                if (start <= 0 || start >= total) return null;
                return (
                  <span
                    key={c.chapter_id}
                    className="scrubber-tick"
                    style={{ left: `${(start / total) * 100}%` }}
                    aria-hidden="true"
                  />
                );
              })}
          </div>
        </div>
      )}

      <nav className="slide-nav glass-pill">
        <button className="nav-btn" onClick={() => onNavigate(index - 1)} disabled={index <= 0} aria-label="Previous slide">
          <IconChevronLeft size={16} />
        </button>
        <span className="slide-counter mono">
          {total ? index + 1 : 0} / {total}
        </span>
        <button className="nav-btn" onClick={() => onNavigate(index + 1)} disabled={index >= total - 1} aria-label="Next slide">
          <IconChevronRight size={16} />
        </button>

        {(onToggleFilmstrip || onToggleAnnotate || onNarrate || onToggleFocus) && <span className="dock-sep" aria-hidden="true" />}

        {onToggleFilmstrip && total > 1 && (
          <button
            type="button"
            className={filmstripOpen ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
            aria-pressed={filmstripOpen}
            onClick={onToggleFilmstrip}
            title="Show slide overview filmstrip (G)"
          >
            <IconFilmstrip size={14} /> Slides
          </button>
        )}

        {onToggleAnnotate && total > 0 && (
          <button
            type="button"
            className={annotating ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
            aria-pressed={annotating}
            onClick={onToggleAnnotate}
            title="Draw directly on top of the slide (A)"
          >
            <IconPen size={14} /> Annotate
          </button>
        )}

        {onNarrate && total > 0 && (
          <button type="button" className="ghost small narrate-btn" onClick={onNarrate} title="Have the professor explain this slide now">
            <IconSparkles size={14} /> Narrate
          </button>
        )}

        {onToggleFocus && (
          <button
            type="button"
            className={focusMode ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
            aria-pressed={focusMode}
            onClick={onToggleFocus}
            aria-label={focusMode ? "Exit focus mode" : "Focus slide stage"}
            title={focusMode ? "Exit focus mode (F)" : "Focus slide stage (F)"}
          >
            {focusMode ? <IconMinimize size={14} /> : <IconMaximize size={14} />}
          </button>
        )}
      </nav>
    </section>
  );
}
