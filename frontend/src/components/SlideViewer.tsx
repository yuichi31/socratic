import { useEffect, useRef, useState, type PointerEvent } from "react";
import { api, type Chapter, type ExtraSlideInfo } from "../api";
import type { SlideAnnotation } from "../protocol";
import { isPending } from "../progressive";
import { extrasAfter, filmstripEntries } from "../extraSlides";
import { withVersion, type RedoDone } from "../slideRedo";
import {
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconExternalLink,
  IconFilmstrip,
  IconMaximize,
  IconMinimize,
  IconPen,
  IconSparkles,
} from "./Icons";
import { AddSlideControl } from "./AddSlideControl";
import { RedoSlideControl } from "./RedoSlideControl";
import { SlideAnnotator } from "./SlideAnnotator";

interface Props {
  projectId: string;
  index: number;
  total: number;
  chapters?: Chapter[];
  slidesMeta?: { index: number; has_html?: boolean; has_svg?: boolean }[];
  hasPdf?: boolean;
  hasHtmlDeck?: boolean;
  /** Slides of the deck that are not drawn yet: shown as placeholders, and their PNGs are not requested. */
  pendingSlides?: number[];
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
  /** Called after a redone slide is saved, so the parent can reload the deck's slide metadata. */
  onSlideRebuilt?: () => void;
  /** Extra slides made after deck slides (interleaved in the filmstrip as "5a", "5b"). */
  extras?: ExtraSlideInfo[];
  /** The extra slide the student has open, shown instead of the deck slide. */
  openExtra?: ExtraSlideInfo | null;
  onOpenExtra?: (extra: ExtraSlideInfo) => void;
  onCloseExtra?: () => void;
  /** Called when an "Add a slide" request finishes, with the new extra (if it could be found). */
  onExtraAdded?: (extra: ExtraSlideInfo | undefined) => void;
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
  slidesMeta = [],
  hasPdf = false,
  hasHtmlDeck = false,
  pendingSlides,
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
  onSlideRebuilt,
  extras = [],
  openExtra = null,
  onOpenExtra,
  onCloseExtra,
  onExtraAdded,
}: Props) {
  const imgRef = useRef<HTMLImageElement>(null);
  const prevIndexRef = useRef(index);
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [draggingScrubber, setDraggingScrubber] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ idx: number; pct: number } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [rebuilt, setRebuilt] = useState<RedoDone | null>(null);

  const slideMeta = slidesMeta.find((s) => s.index === index);
  const drawing = isPending(index, pendingSlides);
  const slideHasHtml = Boolean(slideMeta?.has_html);
  const slideHasSvg = Boolean(slideMeta?.has_svg);
  const openLabel = openExtra
    ? extrasAfter(extras, openExtra.after_index).find((x) => x.extra.extra_id === openExtra.extra_id)?.label
    : undefined;

  /** The slide image, cache-busted once that slide has been redrawn in this viewer. */
  const imageSrc = (i: number) => withVersion(api.slideUrl(projectId, i), rebuilt?.index === i ? rebuilt.version : 0);

  const handleRedrawn = (i: number) => {
    setRebuilt((prev) => ({ index: i, version: (prev?.version ?? 0) + 1 }));
    onSlideRebuilt?.();
  };

  useEffect(() => {
    setExportOpen(false);
  }, [index, projectId]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [exportOpen]);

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
            {drawing && !openExtra ? (
              <div className="slide-pending glass-surface" role="status" aria-live="polite">
                <span className="slide-pending-spinner" aria-hidden="true" />
                <p>Slide {index + 1} is still being drawn…</p>
              </div>
            ) : (
              <img
                ref={imgRef}
                key={`${projectId}:${index}:${openExtra?.extra_id ?? ""}`}
                className={`slide-img dir-${dir}`}
                src={openExtra ? api.extraSlideUrl(projectId, openExtra.extra_id) : imageSrc(index)}
                alt={openExtra ? `Extra slide ${openLabel ?? ""}: ${openExtra.title}` : `Slide ${index + 1}`}
              />
            )}
            {openExtra && (
              <div className="extra-pill glass-pill" role="status">
                <span>
                  Extra slide {openLabel} · {openExtra.title}
                </span>
                {onCloseExtra && (
                  <button type="button" className="autoflip-btn" onClick={onCloseExtra}>
                    ← Back to slide {index + 1}
                  </button>
                )}
              </div>
            )}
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
            {onSendAnnotation && onToggleAnnotate && !drawing && (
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
          {filmstripEntries(total, extras).map((entry) => {
            if (entry.kind === "extra") {
              const active = openExtra?.extra_id === entry.extra.extra_id;
              return (
                <button
                  key={entry.extra.extra_id}
                  type="button"
                  className={active ? "filmstrip-thumb extra active" : "filmstrip-thumb extra"}
                  onClick={() => onOpenExtra?.(entry.extra)}
                  aria-label={`Open extra slide ${entry.label}: ${entry.extra.title}`}
                  aria-current={active ? "page" : undefined}
                >
                  <img src={api.extraSlideUrl(projectId, entry.extra.extra_id)} alt="" loading="lazy" />
                  <span className="filmstrip-num mono">{entry.label}</span>
                </button>
              );
            }
            const i = entry.index;
            const active = i === index && !openExtra;
            return (
              <button
                key={`deck-${i}`}
                ref={(el) => {
                  thumbRefs.current[i] = el;
                }}
                type="button"
                className={active ? "filmstrip-thumb active" : "filmstrip-thumb"}
                onClick={() => onNavigate(i)}
                aria-label={`Jump to slide ${i + 1}`}
                aria-current={active ? "page" : undefined}
              >
                {isPending(i, pendingSlides) ? (
                  <span className="filmstrip-pending" aria-hidden="true" />
                ) : (
                  <img src={imageSrc(i)} alt="" loading="lazy" />
                )}
                <span className="filmstrip-num mono">{i + 1}</span>
              </button>
            );
          })}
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
          <button
            type="button"
            className="ghost small narrate-btn"
            onClick={onNarrate}
            disabled={drawing}
            title={drawing ? "This slide is still being drawn" : "Have the professor explain this slide now"}
          >
            <IconSparkles size={14} /> Narrate
          </button>
        )}

        {slideHasHtml && total > 0 && (
          <RedoSlideControl projectId={projectId} index={index} onRedrawn={handleRedrawn} />
        )}

        {total > 0 && onExtraAdded && (
          <AddSlideControl projectId={projectId} index={index} onAdded={onExtraAdded} />
        )}

        {total > 0 && (
          <div className="export-menu-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className={exportOpen ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
              aria-expanded={exportOpen}
              aria-haspopup="menu"
              onClick={() => setExportOpen((o) => !o)}
              title="Download slides (PDF, offline vector HTML, SVG, PNG) or Markdown notes"
            >
              <IconDownload size={14} /> Download
            </button>
            {exportOpen && (
              <div className="export-menu" role="menu" aria-label="Download options">
                <div className="export-menu-header">
                  <span>Download or save locally</span>
                  <span className="export-menu-sub">Also auto-saved in data/storage/</span>
                </div>
                {hasPdf && (
                  <a
                    role="menuitem"
                    className="export-menu-item"
                    href={api.exportDeckPdfUrl(projectId)}
                    download
                    onClick={() => setExportOpen(false)}
                  >
                    <span>Deck PDF (.pdf)</span>
                    <span className="export-menu-sub">All {total} slides</span>
                  </a>
                )}
                {hasHtmlDeck && (
                  <a
                    role="menuitem"
                    className="export-menu-item"
                    href={api.exportDeckHtmlUrl(projectId)}
                    download
                    onClick={() => setExportOpen(false)}
                  >
                    <span>Vector HTML Deck (.html)</span>
                    <span className="export-menu-sub">Offline · inline SVG &amp; MathML · print to vector PDF</span>
                  </a>
                )}
                {slideHasHtml && (
                  <a
                    role="menuitem"
                    className="export-menu-item"
                    href={api.slideHtmlUrl(projectId, index)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setExportOpen(false)}
                  >
                    <span>Open Vector Slide</span>
                    <span className="export-menu-sub">
                      <IconExternalLink size={11} /> Interactive HTML · Slide {index + 1}
                    </span>
                  </a>
                )}
                {slideHasSvg && (
                  <a
                    role="menuitem"
                    className="export-menu-item"
                    href={api.slideSvgUrl(projectId, index, true)}
                    download
                    onClick={() => setExportOpen(false)}
                  >
                    <span>Slide Diagram (.svg)</span>
                    <span className="export-menu-sub">Editable vector graphic</span>
                  </a>
                )}
                {!drawing && (
                  <a
                    role="menuitem"
                    className="export-menu-item"
                    href={api.slideUrl(projectId, index, true)}
                    download
                    onClick={() => setExportOpen(false)}
                  >
                    <span>This Slide (.png)</span>
                    <span className="export-menu-sub">1600×900 raster image</span>
                  </a>
                )}
                <a
                  role="menuitem"
                  className="export-menu-item"
                  href={api.exportNotesUrl(projectId)}
                  download
                  onClick={() => setExportOpen(false)}
                >
                  <span>Study Notes (.md)</span>
                  <span className="export-menu-sub">Course brief, outline &amp; notes</span>
                </a>
              </div>
            )}
          </div>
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
