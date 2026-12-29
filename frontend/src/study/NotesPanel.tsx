// Notes: this slide first, then everything collected along the way.

import Markdown from "react-markdown";
import { api, type Citation, type Diagram } from "../api";
import { InlineDiagramCard } from "../components/InlineDiagramCard";
import { SlideNotes } from "./SlideNotes";

interface Props {
  projectId: string;
  slideIndex: number;
  slideNotes: Record<string, string[]>;
  notes: string;
  citations: Citation[];
  diagrams: Diagram[];
  /** The tutor takes notes too. */
  auto: boolean;
  onSaveSlide: (bullets: string[]) => Promise<void> | void;
  onEditing: (editing: boolean) => void;
  onGoToSlide: (index: number) => void;
  onPinDiagram?: (diagram: Diagram) => void;
}

const VERDICT: Record<Citation["verdict"], string> = {
  supported: "Still accurate", outdated: "Out of date", incorrect: "Wrong", unclear: "Unclear",
};

export function NotesPanel(p: Props) {
  const others = Object.entries(p.slideNotes)
    .map(([k, bullets]) => ({ index: Number(k), bullets }))
    .filter((s) => Number.isFinite(s.index) && s.index !== p.slideIndex && s.bullets.length > 0)
    .sort((a, b) => a.index - b.index);
  return (
    <>
      <section className="panel-section first">
        <h3>Slide {p.slideIndex + 1}</h3>
        <SlideNotes slideIndex={p.slideIndex} bullets={p.slideNotes[String(p.slideIndex)] ?? []} onSave={p.onSaveSlide} onEditing={p.onEditing} />
        {p.auto && <p className="muted small">The main points appear here as you talk.</p>}
      </section>

      {others.length > 0 && (
        <section className="panel-section">
          <h3>Other slides</h3>
          {others.map((s) => (
            <div key={s.index} className="other-notes">
              <button type="button" className="link" onClick={() => p.onGoToSlide(s.index)}>Slide {s.index + 1}</button>
              <ul className="bullets">{s.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          ))}
        </section>
      )}

      {p.diagrams.length > 0 && (
        <section className="panel-section">
          <h3>Diagrams</h3>
          {[...p.diagrams].reverse().map((d) => (
            <InlineDiagramCard key={d.diagram_id} title={d.title} caption={d.caption} format={d.format} source={d.source}
              slideIndex={d.slide_index} onGoToSlide={p.onGoToSlide} onPinToBoard={p.onPinDiagram ? () => p.onPinDiagram?.(d) : undefined} />
          ))}
        </section>
      )}

      {p.citations.length > 0 && (
        <section className="panel-section">
          <h3>Checked on the web</h3>
          {[...p.citations].reverse().map((c) => (
            <article key={`${c.slide_index}:${c.claim}`} className={`fact ${c.verdict}`}>
              <p><strong>{VERDICT[c.verdict]}</strong>, <button type="button" className="link" onClick={() => p.onGoToSlide(c.slide_index)}>slide {c.slide_index + 1}</button></p>
              <blockquote>{c.claim}</blockquote>
              {c.note && <p>{c.note}</p>}
              <p className="small">
                {c.sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a>)}
              </p>
            </article>
          ))}
        </section>
      )}

      {p.notes.trim() && (
        <section className="panel-section prose">
          <h3>Study notes</h3>
          <Markdown
            components={{
              code({ className, children }) {
                const raw = String(children).replace(/\n$/, "");
                return className?.includes("language-mermaid")
                  ? <InlineDiagramCard title="Concept map" format="mermaid" source={raw} />
                  : <code className={className}>{children}</code>;
              },
            }}
          >
            {p.notes}
          </Markdown>
        </section>
      )}
      <p className="panel-section"><a className="link" href={api.exportNotesUrl(p.projectId)} download>Download all notes</a></p>
    </>
  );
}
