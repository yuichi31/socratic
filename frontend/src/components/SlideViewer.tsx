import { useEffect } from "react";
import { api } from "../api";

interface Props {
  projectId: string;
  index: number;
  total: number;
  onNavigate: (index: number) => void;
}

/** The current slide, as the same PNG the tutor sees, with prev/next and arrow keys. */
export function SlideViewer({ projectId, index, total, onNavigate }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") onNavigate(index + 1);
      if (e.key === "ArrowLeft") onNavigate(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onNavigate]);

  return (
    <section className="slide-viewer">
      <div className="slide-frame">
        {total > 0 ? (
          <img src={api.slideUrl(projectId, index)} alt={`Slide ${index + 1}`} />
        ) : (
          <p className="muted">This deck has no slides.</p>
        )}
      </div>
      <nav className="slide-nav">
        <button onClick={() => onNavigate(index - 1)} disabled={index <= 0} aria-label="Previous slide">
          ←
        </button>
        <span>
          {total ? index + 1 : 0} / {total}
        </span>
        <button onClick={() => onNavigate(index + 1)} disabled={index >= total - 1} aria-label="Next slide">
          →
        </button>
      </nav>
    </section>
  );
}
