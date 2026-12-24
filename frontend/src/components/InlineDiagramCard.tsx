import { useEffect, useState } from "react";
import { renderDiagram, svgDataUrl } from "../whiteboard/diagrams";
import { Dialog } from "../ui/controls";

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

  const name = title || "Diagram";
  return (
    <figure className="diagram">
      {imgUrl ? (
        <button type="button" className="diagram-stage" aria-label={`Enlarge: ${name}`} onClick={() => setZoomOpen(true)}>
          <img src={imgUrl} alt={caption || name} loading="lazy" />
        </button>
      ) : error ? (
        <pre>{source}</pre>
      ) : (
        <p className="muted" role="status">Drawing</p>
      )}
      <figcaption className="diagram-foot">
        <span>
          {caption || title}
          {typeof slideIndex === "number" && onGoToSlide && (
            <> <button type="button" className="link" onClick={() => onGoToSlide(slideIndex)}>Slide {slideIndex + 1}</button></>
          )}
        </span>
        {onPinToBoard && <button type="button" className="link" onClick={onPinToBoard}>Open in sketchpad</button>}
      </figcaption>
      {zoomOpen && imgUrl && (
        <Dialog title={name} wide onClose={() => setZoomOpen(false)}>
          <div className="diagram-large"><img src={imgUrl} alt={caption || name} /></div>
          {caption && <p className="muted">{caption}</p>}
        </Dialog>
      )}
    </figure>
  );
}
