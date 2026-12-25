// One question with its answer: choose or write while it is open, see what was right and why once it is graded.
// Quiz cards in the lesson, skill tests and offline lectures all show questions this way.

import { useEffect, useRef } from "react";
import type { ItemGrade, ItemSubmission, PublicItem } from "../api";
import { PenMark, PenRing } from "../components/PenMarks";
import { RichText } from "../text/RichText";
import { isTyping } from "../ui/controls";

export const VERDICT = { correct: "That's right.", partial: "Partly right.", incorrect: "Not yet." } as const;

/** What the student gave, before or after it was graded. */
type Given = { text?: string; choice?: number | null } | undefined;

/** Is there enough of an answer to check? */
export const answered = (item: PublicItem, a: Given): boolean => (item.kind === "mcq" ? typeof a?.choice === "number" : Boolean(a?.text?.trim()));

interface Props {
  item: PublicItem;
  answer: Given;
  onAnswer: (answer: ItemSubmission) => void;
  grade?: ItemGrade | null;
  /** Can still be changed. */
  open: boolean;
  /** Number keys choose and Enter checks. */
  keys?: boolean;
  onEnter?: () => void;
}

export function QuizItem({ item, answer, onAnswer, grade, open, keys = false, onEnter }: Props) {
  const options = item.options ?? [];
  const chosen = answer?.choice ?? null;
  const ready = answered(item, answer);
  const latest = useRef({ ready, onAnswer, onEnter });
  latest.current = { ready, onAnswer, onEnter };
  useEffect(() => {
    if (!keys || !open || item.kind !== "mcq") return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const picked = Number(e.key) - 1;
      if (picked >= 0 && picked < options.length) {
        e.preventDefault();
        latest.current.onAnswer({ choice: picked });
      } else if (e.key === "Enter" && latest.current.ready && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        latest.current.onEnter?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, open, item.kind, options.length]);

  return (
    <>
      <p className="quiz-prompt"><RichText text={item.prompt} /></p>
      {item.kind === "mcq" ? (
        <div className="quiz-options" role="radiogroup" aria-label="Answers">
          {options.map((option, i) => {
            const right = grade && item.correct === i;
            const wrong = grade && chosen === i && item.correct !== i;
            const why = (right || wrong) && item.explanations?.[i];
            return (
              <button
                key={i} type="button" role="radio" aria-checked={chosen === i} disabled={!open}
                className={`quiz-option${right ? " right" : ""}${wrong ? " wrong" : ""}`}
                onClick={() => onAnswer({ choice: i })}
              >
                <span className="quiz-mark" aria-hidden="true">
                  {right ? <PenMark kind="tick" size={22} /> : wrong ? <PenMark kind="cross" size={20} /> : i + 1}
                  {chosen === i && !right && !wrong && <PenRing />}
                </span>
                <span>
                  <RichText text={option} />
                  {why && <span className="quiz-why"><span><RichText text={why} /></span></span>}
                </span>
              </button>
            );
          })}
        </div>
      ) : grade ? (
        <p className="quiz-given">{answer?.text}</p>
      ) : (
        <textarea
          className="field quiz-text" rows={3} value={answer?.text ?? ""} disabled={!open} placeholder="A sentence or two, in your own words"
          aria-label="Your answer" onChange={(e) => onAnswer({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready) onEnter?.();
          }}
        />
      )}
      {grade && (
        <p className={`quiz-verdict ${grade.verdict}`} role="status">
          <strong>{VERDICT[grade.verdict]}</strong> {item.kind !== "mcq" && <RichText text={grade.feedback} />}
        </p>
      )}
    </>
  );
}
