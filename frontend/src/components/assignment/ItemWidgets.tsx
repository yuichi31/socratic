// One widget per assignment item kind, chosen by WIDGETS[item.kind].
// Add a kind: write a widget with WidgetProps and register it below (and on the
// server: backend/curriculum/models.py + grading.py).

import { useEffect, useRef, useState, type ComponentType } from "react";
import type { ItemGrade, ItemKind, PublicItem } from "../../api";
import { Recorder } from "../../audio/recorder";
import { WhiteboardCanvas, type WhiteboardHandle } from "../WhiteboardCanvas";
import { templateSegments, type Draft } from "./draft";

export interface WidgetProps {
  item: PublicItem;
  draft: Draft;
  onChange: (draft: Draft) => void;
  grade?: ItemGrade; // present once graded (widget becomes read-only)
  submitted?: { text: string; blanks: Record<string, string>; transcript: string; choice?: number | null };
  canvasRef: (handle: WhiteboardHandle | null) => void;
  onDrawingChange: () => void;
  onRecordingChange: (recording: boolean) => void;
}

function ShortAnswer({ item, draft, onChange, grade, submitted }: WidgetProps) {
  return (
    <>
      <textarea
        rows={4}
        value={grade ? submitted?.text ?? "" : draft.text}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
        readOnly={Boolean(grade)}
        placeholder="Explain in your own words…"
      />
      {grade && item.rubric && <p className="muted small">Full credit needed: {item.rubric}</p>}
    </>
  );
}

// Display only (the server grades): hide the expected answer next to blanks that were right.
const sameAnswer = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function FillBlank({ item, draft, onChange, grade, submitted }: WidgetProps) {
  const segments = templateSegments(item.template);
  const value = (id: string) => (grade ? submitted?.blanks[id] ?? "" : draft.blanks[id] ?? "");
  return (
    <div className={item.code ? "fill-blank code" : "fill-blank"}>
      {segments.map((text, i) => (
        <span key={i}>
          {text}
          {i < item.blank_ids.length && (
            <>
              <input
                className="blank"
                aria-label={`Blank ${i + 1}`}
                value={value(item.blank_ids[i])}
                readOnly={Boolean(grade)}
                size={Math.max(6, value(item.blank_ids[i]).length + 1)}
                onChange={(e) => onChange({ ...draft, blanks: { ...draft.blanks, [item.blank_ids[i]]: e.target.value } })}
              />
              {grade && item.answers && !sameAnswer(value(item.blank_ids[i]), item.answers[item.blank_ids[i]]) && (
                <sup className="expected">{item.answers[item.blank_ids[i]]}</sup>
              )}
            </>
          )}
        </span>
      ))}
    </div>
  );
}

const LETTERS = "ABCDE";

/** One correct option; after grading, every option shows why it is right or wrong. */
function MultipleChoice({ item, draft, onChange, grade, submitted }: WidgetProps) {
  const chosen = grade ? submitted?.choice ?? null : draft.choice ?? null;
  return (
    <div className="mcq" role="radiogroup" aria-label="Options">
      {(item.options ?? []).map((option, i) => {
        const isCorrect = grade && item.correct === i;
        const isWrongPick = grade && chosen === i && item.correct !== i;
        const cls = ["mcq-option", chosen === i ? "chosen" : "", isCorrect ? "right" : "", isWrongPick ? "wrong" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={chosen === i}
            className={cls}
            disabled={Boolean(grade)}
            onClick={() => onChange({ ...draft, choice: i })}
          >
            <span className="mcq-letter">{LETTERS[i]}</span>
            <span className="mcq-text">
              {option}
              {grade && item.explanations?.[i] && (isCorrect || chosen === i) && (
                <span className="mcq-why">{item.explanations[i]}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Sketch({ grade, canvasRef, onDrawingChange }: WidgetProps) {
  return grade ? (
    <p className="muted small">Your sketch was graded below.</p>
  ) : (
    <div className="item-canvas">
      <WhiteboardCanvas ref={canvasRef} onDrawingChange={onDrawingChange} />
    </div>
  );
}

function TeachBack(props: WidgetProps) {
  const { draft, onChange, grade, submitted, onRecordingChange } = props;
  const recorder = useRef(new Recorder());
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const rec = recorder.current;
    return () => {
      rec.abort();
    };
  }, []);

  const toggle = async () => {
    setError(null);
    try {
      if (recorder.current.recording) {
        const audio = await recorder.current.stop();
        setRecording(false);
        onRecordingChange(false);
        onChange({ ...draft, audio });
      } else {
        onRecordingChange(true);
        await recorder.current.start();
        setRecording(true);
      }
    } catch (err) {
      setRecording(false);
      onRecordingChange(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (grade) return <p className="muted small">You said: {submitted?.transcript || "(nothing transcribed)"}</p>;
  return (
    <>
      <div className="teach-back-controls">
        <button type="button" className={recording ? "recording" : ""} onClick={toggle}>
          {recording ? "■ Stop recording" : draft.audio ? "● Re-record explanation" : "● Record explanation"}
        </button>
        <span className="muted small">
          {recording ? "Teach it out loud while you draw…" : draft.audio ? "Recording saved." : "Explain it as if teaching a newcomer."}
        </span>
      </div>
      {error && <p className="error small">{error}</p>}
      <Sketch {...props} />
    </>
  );
}

export const WIDGETS: Record<ItemKind, ComponentType<WidgetProps>> = {
  short_answer: ShortAnswer,
  fill_blank: FillBlank,
  whiteboard: Sketch,
  teach_back: TeachBack,
  mcq: MultipleChoice,
};

export const KIND_LABEL: Record<ItemKind, string> = {
  short_answer: "Short answer",
  fill_blank: "Fill in the blanks",
  whiteboard: "Whiteboard challenge",
  teach_back: "Teach-back",
  mcq: "Multiple choice",
};
