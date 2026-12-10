import { useRef, useState } from "react";
import type { PublicAssignment } from "../../api";
import type { WhiteboardHandle } from "../WhiteboardCanvas";
import { buildSubmission, emptyDraft, isAnswered, type Draft } from "./draft";
import { KIND_LABEL, WIDGETS } from "./ItemWidgets";

interface Props {
  assignment: PublicAssignment;
  onSubmit: (answers: Awaited<ReturnType<typeof buildSubmission>>) => Promise<void>;
  onDebrief: () => void;
  onClose: () => void;
  /** True while the focused item must be answered from memory (slide hidden). */
  onHideSlide: (hide: boolean) => void;
  onRecordingChange: (recording: boolean) => void;
}

const VERDICT_LABEL = { correct: "Correct", partial: "Partly right", incorrect: "Not yet" } as const;

/** Renders any assignment (checkpoint, recap or final exam) with one widget per item. */
export function AssignmentPanel({ assignment, onSubmit, onDebrief, onClose, onHideSlide, onRecordingChange }: Props) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [drawn, setDrawn] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvases = useRef<Record<string, WhiteboardHandle | null>>({});
  const graded = assignment.status === "graded";
  const unanswered = assignment.items.filter((i) => !isAnswered(i, drafts[i.id], Boolean(drawn[i.id]))).length;

  const submit = async () => {
    if (unanswered && !confirm(`${unanswered} item(s) are unanswered and will be marked wrong. Submit anyway?`)) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(await buildSubmission(assignment.items, drafts, canvases.current));
      onHideSlide(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="assignment" onFocusCapture={(e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-item]")?.dataset.item;
      const item = assignment.items.find((i) => i.id === id);
      onHideSlide(!graded && Boolean(item?.hide_slide));
    }}>
      <header>
        <div>
          <h2>{assignment.title}</h2>
          {graded ? (
            <p className="score">Score: {Math.round((assignment.score ?? 0) * 100)}%</p>
          ) : (
            <p className="muted small">
              {assignment.kind === "recap"
                ? "Same ideas, new situations. Answer without looking back at the slides."
                : "Answer from memory. Sketch items hide the slide while you work on them."}
            </p>
          )}
        </div>
        <button className="ghost" onClick={() => { onHideSlide(false); onClose(); }}>
          {!graded && assignment.kind === "recap" ? "Skip for now" : "Close"}
        </button>
      </header>

      <ol className="items">
        {assignment.items.map((item) => {
          const Widget = WIDGETS[item.kind];
          const grade = assignment.grades.find((g) => g.item_id === item.id);
          return (
            <li key={item.id} data-item={item.id} className={`item ${grade?.verdict ?? ""}`}
                onPointerDown={() => onHideSlide(!graded && item.hide_slide)}>
              <div className="item-head">
                <span className="kind">{KIND_LABEL[item.kind]}</span>
                <span className="muted small">{"●".repeat(item.difficulty)}</span>
              </div>
              <p className="prompt">{item.prompt}</p>
              <Widget
                item={item}
                draft={drafts[item.id] ?? emptyDraft()}
                onChange={(d) => setDrafts((all) => ({ ...all, [item.id]: d }))}
                grade={grade}
                submitted={assignment.answers[item.id]}
                canvasRef={(h) => (canvases.current[item.id] = h)}
                onDrawingChange={() => setDrawn((all) => ({ ...all, [item.id]: true }))}
                onRecordingChange={onRecordingChange}
              />
              {grade && (
                <p className={`feedback ${grade.verdict}`}>
                  <strong>{VERDICT_LABEL[grade.verdict]}.</strong> {grade.feedback}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {error && <p className="error">{error}</p>}
      <footer>
        {graded ? (
          <button onClick={onDebrief}>Talk it through with the tutor</button>
        ) : (
          <button onClick={submit} disabled={busy}>{busy ? "Grading…" : "Submit for grading"}</button>
        )}
      </footer>
    </section>
  );
}
