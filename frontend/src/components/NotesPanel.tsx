import Markdown from "react-markdown";
import type { Citation, Diagram } from "../api";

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
 * What the background workers produced: the Scribe's notes, web fact-checks of
 * slide claims (with sources), and the diagrams the tutor drew.
 */
export function NotesPanel({ notes, citations, diagrams, onGoToSlide, onShowDiagram }: Props) {
  const empty = !notes.trim() && citations.length === 0 && diagrams.length === 0;
  return (
    <div className="notes-panel">
      {empty && (
        <p className="muted">
          Notes appear here as you study: the tutor takes notes every few turns and when you move to a new chapter,
          fact-checks slide claims on the web, and keeps the diagrams it draws.
        </p>
      )}

      {citations.length > 0 && (
        <section>
          <h3>Fact-checks</h3>
          {[...citations].reverse().map((c) => (
            <article key={`${c.slide_index}:${c.claim}`} className={`citation verdict-${c.verdict}`}>
              <header>
                <span className={`badge verdict-${c.verdict}`}>{VERDICT_LABEL[c.verdict]}</span>
                <button className="link" onClick={() => onGoToSlide(c.slide_index)}>slide {c.slide_index + 1}</button>
              </header>
              <p className="claim">“{c.claim}”</p>
              {c.note && <p>{c.note}</p>}
              {c.sources.length > 0 && (
                <p className="sources">
                  {c.sources.map((s) => (
                    <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a>
                  ))}
                </p>
              )}
            </article>
          ))}
        </section>
      )}

      {diagrams.length > 0 && (
        <section>
          <h3>Diagrams</h3>
          <ul className="diagram-list">
            {[...diagrams].reverse().map((d) => (
              <li key={d.diagram_id}>
                <button className="link" onClick={() => onShowDiagram(d)}>{d.title}</button>
                <span className="muted"> · slide {d.slide_index + 1}{d.caption ? ` · ${d.caption}` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {notes.trim() && (
        <section className="notes-markdown">
          <h3>Notes</h3>
          <Markdown>{notes}</Markdown>
        </section>
      )}
    </div>
  );
}
