import { useEffect, useState } from "react";
import { renderDiagram, svgDataUrl } from "../whiteboard/diagrams";
import { IconExpand, IconWhiteboard, IconX } from "./Icons";

interface Props {
  title?: string;
  caption?: string;
  format: "mermaid" | "svg";
  source: string;
  slideIndex?: number;
  onGoToSlide?: (index: number) => void;
  onPinToBoard?: () => void;
}

const mermaidPreviewCache = new Map<string, string>();

/**
 * Renders SVG (instant XSS-safe data URL) or Mermaid diagrams directly inline
 * inside tutor chat bubbles and study notes, with lightbox zoom & pin-to-whiteboard.
 */
export function InlineDiagramCard({
  title,
  caption,
  format,
  source,
  slideIndex,
  onGoToSlide,
  onPinToBoard,
}: Props) {
  const cached = format === "mermaid" ? mermaidPreviewCache.get(source) : svgDataUrl(source);
  const [imgUrl, setImgUrl] = useState<string | null>(cached ?? null);
  const [error, setError] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    if (format === "svg") {
      setImgUrl(svgDataUrl(source));
      setError(null);
      return;
    }
    const hit = mermaidPreviewCache.get(source);
    if (hit) {
      setImgUrl(hit);
      setError(null);
      return;
    }
    let cancelled = false;
    renderDiagram("mermaid", source)
      .then((rendered) => {
        if (cancelled) return;
        const url = URL.createObjectURL(rendered.png);
        mermaidPreviewCache.set(source, url);
        setImgUrl(url);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [format, source]);

  return (
    <>
      <figure className="inline-diagram-card">
        <div className="inline-diagram-head">
          <div className="inline-diagram-meta">
            <span className="diagram-fmt-badge mono">{format === "svg" ? "SVG" : "Diagram"}</span>
            {title && <strong className="inline-diagram-title">{title}</strong>}
            {typeof slideIndex === "number" && onGoToSlide && (
              <button type="button" className="link mono small" onClick={() => onGoToSlide(slideIndex)}>
                slide {slideIndex + 1}
              </button>
            )}
          </div>
          <div className="inline-diagram-actions">
            {imgUrl && (
              <button
                type="button"
                className="ghost small icon-label"
                onClick={() => setZoomOpen(true)}
                aria-label="Expand diagram"
                title="Expand diagram"
              >
                <IconExpand size={12} /> Zoom
              </button>
            )}
            {onPinToBoard && (
              <button
                type="button"
                className="ghost small icon-label"
                onClick={onPinToBoard}
                title="Open & edit on the slide whiteboard"
              >
                <IconWhiteboard size={12} /> Pin to whiteboard
              </button>
            )}
          </div>
        </div>

        <div className="inline-diagram-stage">
          {imgUrl ? (
            <button type="button" className="diagram-img-trigger" onClick={() => setZoomOpen(true)} title="Click to enlarge">
              <img src={imgUrl} alt={title || "Visual explanation diagram"} loading="lazy" />
            </button>
          ) : error ? (
            <pre className="inline-diagram-fallback mono">{source}</pre>
          ) : (
            <div className="inline-diagram-loading muted small">Rendering visual…</div>
          )}
        </div>

        {caption && <figcaption className="inline-diagram-caption muted small">{caption}</figcaption>}
      </figure>

      {zoomOpen && imgUrl && (
        <div
          className="modal-backdrop diagram-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={title || "Diagram preview"}
          onClick={() => setZoomOpen(false)}
        >
          <div className="diagram-lightbox" onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <span className="eyebrow">{format.toUpperCase()} VISUAL</span>
                <h3>{title || "Diagram"}</h3>
              </div>
              <div className="inline-diagram-actions">
                {onPinToBoard && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      setZoomOpen(false);
                      onPinToBoard();
                    }}
                  >
                    <IconWhiteboard size={13} /> Pin to whiteboard
                  </button>
                )}
                <button type="button" className="ghost icon-btn" aria-label="Close diagram preview" onClick={() => setZoomOpen(false)}>
                  <IconX size={16} />
                </button>
              </div>
            </header>
            <div className="diagram-lightbox-body">
              <img src={imgUrl} alt={title || "Visual explanation diagram"} />
            </div>
            {caption && <p className="muted small">{caption}</p>}
          </div>
        </div>
      )}
    </>
  );
}
