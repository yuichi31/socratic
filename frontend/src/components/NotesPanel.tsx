import Markdown from "react-markdown";
import { api, type Citation, type Diagram } from "../api";
import type { NotesMode } from "../protocol";
import { IconDownload, IconExternalLink, IconFileText } from "./Icons";
import { InlineDiagramCard } from "./InlineDiagramCard";

interface Props {
  projectId?: string;
  notes: string;
  citations: Citation[];
  diagrams: Diagram[];
  slideNotes?: Record<string, string[]>;
  notesMode?: NotesMode;
  onChangeNotesMode?: (mode: NotesMode) => void;
  onGoToSlide: (index: number) => void;
  onShowDiagram: (diagram: Diagram) => void;
}

const VERDICT_LABEL: Record<Citation["verdict"], string> = {
  supported: "Still accurate",
  outdated: "Outdated",
  incorrect: "Incorrect",
  unclear: "Unclear",
};

/**
 * Visual-first Notes tab:
 *   - Auto AI vs Manual note-taking toggle banner + offline Markdown download
 *   - Slide-by-slide bullet notes summary
 *   - Inline visual diagrams (from Visual Worker & fenced ```mermaid blocks in Scribe notes)
 *   - Grounded web fact-check citations
 *   - Formatted Scribe Markdown takeaways
 */
export function NotesPanel({
  projectId,
  notes,
  citations,
  diagrams,
  slideNotes = {},
  notesMode = "auto",
  onChangeNotesMode,
  onGoToSlide,
  onShowDiagram,
}: Props) {
  const slideEntries = Object.entries(slideNotes)
    .map(([k, bullets]) => [Number(k), bullets] as const)
    .filter(([idx, bullets]) => Number.isFinite(idx) && bullets.length > 0)
    .sort((a, b) => a[0] - b[0]);

  const empty = !notes.trim() && citations.length === 0 && diagrams.length === 0 && slideEntries.length === 0;
  return (
    <div className="notes-panel">
      {(onChangeNotesMode || projectId) && (
        <div className="notes-mode-banner">
          <div className="notes-mode-copy">
            <strong>{notesMode === "manual" ? "Manual notes only" : "Auto AI note-taking"}</strong>
            <span className="muted small">
              {notesMode === "manual"
                ? "Automatic AI Scribe calls are off — jot your own bullets below each slide."
                : "Tutor automatically summarizes key takeaways per slide and in study notes."}
            </span>
          </div>
          <div className="notes-banner-actions">
            {onChangeNotesMode && (
              <div className="notes-mode-switch" role="group" aria-label="Note-taking mode">
                <button
                  type="button"
                  className={notesMode === "auto" ? "on" : ""}
                  aria-pressed={notesMode === "auto"}
                  onClick={() => onChangeNotesMode("auto")}
                >
                  Auto AI
                </button>
                <button
                  type="button"
                  className={notesMode === "manual" ? "on" : ""}
                  aria-pressed={notesMode === "manual"}
                  onClick={() => onChangeNotesMode("manual")}
                >
                  Manual
                </button>
              </div>
            )}
            {projectId && (
              <a
                className="ghost-btn small notes-export-btn"
                href={api.exportNotesUrl(projectId)}
                download
                title="Download offline Markdown notes (also auto-saved locally in data/storage/)"
              >
                <IconDownload size={13} /> Download .md
              </a>
            )}
          </div>
        </div>
      )}

      {empty && (
        <div className="empty-notes muted">
          <IconFileText size={22} />
          <p>
            {notesMode === "manual"
              ? "Auto AI note-taking is off. Add point-form notes directly under any slide to build your deck summary."
              : "Visual notes appear here as you study: the tutor summarizes key takeaways per slide and builds diagrams every few turns."}
          </p>
        </div>
      )}

      {slideEntries.length > 0 && (
        <section className="slide-notes-summary">
          <h3>Slide-by-slide notes</h3>
          <div className="slide-notes-summary-list">
            {slideEntries.map(([idx, bullets]) => (
              <div key={idx} className="slide-notes-summary-card">
                <button type="button" className="link mono small" onClick={() => onGoToSlide(idx)}>
                  Slide {idx + 1}
                </button>
                <ul>
                  {bullets.map((b, bi) => (
                    <li key={bi}>{b}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {diagrams.length > 0 && (
        <section className="notes-diagrams">
          <h3>Visual diagrams</h3>
          <div className="diagram-cards-grid">
            {[...diagrams].reverse().map((d) => (
              <InlineDiagramCard
                key={d.diagram_id}
                title={d.title}
                caption={d.caption}
                format={d.format}
                source={d.source}
                slideIndex={d.slide_index}
                onGoToSlide={onGoToSlide}
                onPinToBoard={() => onShowDiagram(d)}
              />
            ))}
          </div>
        </section>
      )}

      {citations.length > 0 && (
        <section>
          <h3>Fact-checks</h3>
          {[...citations].reverse().map((c) => (
            <article key={`${c.slide_index}:${c.claim}`} className={`citation verdict-${c.verdict}`}>
              <header>
                <span className={`badge verdict-${c.verdict}`}>{VERDICT_LABEL[c.verdict]}</span>
                <button className="link mono small" onClick={() => onGoToSlide(c.slide_index)}>
                  slide {c.slide_index + 1}
                </button>
              </header>
              <p className="claim">“{c.claim}”</p>
              {c.note && <p>{c.note}</p>}
              {c.sources.length > 0 && (
                <p className="sources">
                  {c.sources.map((s) => (
                    <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" className="source-link">
                      {s.title} <IconExternalLink size={11} />
                    </a>
                  ))}
                </p>
              )}
            </article>
          ))}
        </section>
      )}

      {notes.trim() && (
        <section className="notes-markdown">
          <h3>Study notes</h3>
          <Markdown
            components={{
              code({ className, children }) {
                const raw = String(children).replace(/\n$/, "");
                if (className?.includes("language-mermaid")) {
                  return <InlineDiagramCard title="Concept map" format="mermaid" source={raw} />;
                }
                return <code className={className}>{children}</code>;
              },
            }}
          >
            {notes}
          </Markdown>
        </section>
      )}
    </div>
  );
}
