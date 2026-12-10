import Markdown from "react-markdown";
import type { Citation, Diagram } from "../api";
import { IconExternalLink, IconFileText } from "./Icons";
import { InlineDiagramCard } from "./InlineDiagramCard";

interface Props {
  notes: string;
  citations: Citation[];
  diagrams: Diagram[];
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
 *   - Inline visual diagrams (from Visual Worker & fenced ```mermaid blocks in Scribe notes)
 *   - Grounded web fact-check citations
 *   - Formatted Scribe Markdown takeaways
 */
export function NotesPanel({ notes, citations, diagrams, onGoToSlide, onShowDiagram }: Props) {
  const empty = !notes.trim() && citations.length === 0 && diagrams.length === 0;
  return (
    <div className="notes-panel">
      {empty && (
        <div className="empty-notes muted">
          <IconFileText size={22} />
          <p>
            Visual notes appear here as you study: the tutor summarizes key takeaways with diagrams every few turns,
            fact-checks slide claims on the web, and saves sketches.
          </p>
        </div>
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
