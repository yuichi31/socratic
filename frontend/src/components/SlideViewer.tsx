import { useEffect } from "react";
import { api } from "../api";

interface Props {
  projectId: string;
  index: number;
  total: number;
  onNavigate: (index: number) => void;
  onNarrate?: () => void;
}

/** The current slide, preloading neighbours for instant transitions and crisp navigation. */
export function SlideViewer({ projectId, index, total, onNavigate, onNarrate }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") onNavigate(index + 1);
      if (e.key === "ArrowLeft") onNavigate(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onNavigate]);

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

  const pct = total > 0 ? ((index + 1) / total) * 100 : 0;

  return (
    <section className="slide-viewer">
      <div className="slide-frame">
        {total > 0 ? (
          <img key={`${projectId}:${index}`} className="slide-img" src={api.slideUrl(projectId, index)} alt={`Slide ${index + 1}`} />
        ) : (
          <p className="muted">This deck has no slides.</p>
        )}
      </div>
      <div className="slide-progress" aria-hidden="true">
        <div className="slide-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <nav className="slide-nav glass-pill">
        <button className="nav-btn" onClick={() => onNavigate(index - 1)} disabled={index <= 0} aria-label="Previous slide">
          ←
        </button>
        <span className="slide-counter">
          {total ? index + 1 : 0} / {total}
        </span>
        <button className="nav-btn" onClick={() => onNavigate(index + 1)} disabled={index >= total - 1} aria-label="Next slide">
          →
        </button>
        {onNarrate && total > 0 && (
          <button type="button" className="ghost small narrate-btn" onClick={onNarrate} title="Have the professor explain this slide now">
            Narrate
          </button>
        )}
      </nav>
    </section>
  );
}
