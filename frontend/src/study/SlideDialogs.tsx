// Dialogs opened from the slide's menu: every slide at once, asking for a new or redrawn slide, downloads.

import { useState } from "react";
import { api, type Chapter, type ExtraSlideInfo } from "../api";
import { filmstripEntries } from "../extraSlides";
import { isPending } from "../progressive";
import { REDO_MAX_CHARS } from "../slideRedo";
import { Dialog } from "../ui/controls";
import { slideSrc } from "./Stage";

export function AllSlidesDialog({ projectId, total, index, chapters, extras, pending, versions, onGo, onOpenExtra, onClose }: {
  projectId: string; total: number; index: number; chapters: Chapter[]; extras: ExtraSlideInfo[]; pending?: number[];
  versions: Record<number, number>; onGo: (slide: number) => void; onOpenExtra: (extra: ExtraSlideInfo) => void; onClose: () => void;
}) {
  const entries = filmstripEntries(total, extras);
  const slideOf = (e: (typeof entries)[number]) => (e.kind === "extra" ? e.extra.after_index : e.index);
  const groups = chapters.length
    ? chapters.map((c) => ({ title: c.title, entries: entries.filter((e) => slideOf(e) >= c.slide_range[0] && slideOf(e) <= c.slide_range[1]) }))
    : [{ title: "", entries }];
  return (
    <Dialog title="All slides" wide onClose={onClose}>
      {groups.map((g) => (
        <section key={g.title} className="slide-group">
          {g.title && <h3>{g.title}</h3>}
          <div className="slide-grid">
            {g.entries.map((e) => {
              const here = e.kind !== "extra" && e.index === index;
              const name = e.kind === "extra" ? e.label : String(e.index + 1);
              return (
                <button
                  key={e.kind === "extra" ? e.extra.extra_id : e.index} type="button" className="slide-thumb"
                  aria-label={e.kind === "extra" ? `Extra slide ${name}: ${e.extra.title}` : `Slide ${name}`} aria-current={here ? "true" : undefined}
                  onClick={() => {
                    onClose();
                    if (e.kind === "extra") {
                      onGo(e.extra.after_index);
                      onOpenExtra(e.extra);
                    } else onGo(e.index);
                  }}
                >
                  {e.kind !== "extra" && isPending(e.index, pending)
                    ? <span className="thumb-pending">Being drawn</span>
                    : <img loading="lazy" alt="" src={e.kind === "extra" ? api.extraSlideUrl(projectId, e.extra.extra_id) : slideSrc(projectId, e.index, versions)} />}
                  <span className="tabular">{name}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </Dialog>
  );
}

const REQUEST = {
  add: {
    title: "Add a slide after this one", label: "What should it show?", placeholder: "Another worked example, with bigger numbers",
    submit: "Add the slide", min: 3,
  },
  redraw: {
    title: "Redraw this slide", label: "What should change? You can leave this empty.", placeholder: "Simpler, with one picture instead of the table",
    submit: "Redraw it", min: 0,
  },
} as const;

export function SlideRequestDialog({ kind, onSubmit, onClose }: {
  kind: keyof typeof REQUEST; onSubmit: (request: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const copy = REQUEST[kind];
  return (
    <Dialog title={copy.title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(text.trim());
          onClose();
        }}
      >
        <label className="dialog-field">
          {copy.label}
          <textarea data-autofocus className="field" rows={3} maxLength={REDO_MAX_CHARS} value={text} placeholder={copy.placeholder}
            onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="muted small">It takes about a minute. You can keep going in the meantime.</p>
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={text.trim().length < copy.min}>{copy.submit}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function DownloadDialog({ projectId, index, total, hasPdf, hasHtmlDeck, slide, onClose }: {
  projectId: string; index: number; total: number; hasPdf?: boolean; hasHtmlDeck?: boolean;
  slide?: { has_html?: boolean; has_svg?: boolean }; onClose: () => void;
}) {
  const files = [
    hasPdf && { name: `All ${total} slides`, type: "PDF", href: api.exportDeckPdfUrl(projectId) },
    hasHtmlDeck && { name: `All ${total} slides, for offline viewing`, type: "HTML", href: api.exportDeckHtmlUrl(projectId) },
    { name: "Your notes and the outline", type: "Markdown", href: api.exportNotesUrl(projectId) },
    { name: "Review cards for Anki", type: "TSV", href: api.ankiUrl(projectId) },
    { name: `Slide ${index + 1}`, type: "PNG", href: api.slideUrl(projectId, index, true) },
    slide?.has_svg && { name: `The diagram on slide ${index + 1}`, type: "SVG", href: api.slideSvgUrl(projectId, index, true) },
  ].filter((f): f is { name: string; type: string; href: string } => Boolean(f));
  return (
    <Dialog title="Download" onClose={onClose}>
      <ul className="downloads">
        {files.map((f) => (
          <li key={f.href}>
            <a className="menu-item" href={f.href} download onClick={onClose}>{f.name}<span className="muted small">{f.type}</span></a>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
