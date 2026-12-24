// One quiz question as a card in the conversation: choose or write, check, see why.

import { useEffect, useRef, useState } from "react";
import type { ItemSubmission } from "../api";
import { IconAlertCircle } from "../components/Icons";
import { RichText } from "../text/RichText";
import { isTyping } from "../ui/controls";
import { PenMark, PenRing } from "../components/PenMarks";
import { useSmoothHeight } from "../ui/motion";
import type { CheckCard } from "./useQuickChecks";

interface Props {
  card: CheckCard;
  /** The card number keys and Enter answer. */
  active: boolean;
  /** What "carry on" does after answering: move to the next slide, when there is one. */
  onContinue?: () => void;
  onSubmit: (answer: ItemSubmission) => void;
  onSkip: (skipped: boolean) => void;
  onRetry: () => void;
  onDiscuss: () => void;
}

const VERDICT = { correct: "That's right.", partial: "Partly right.", incorrect: "Not yet." } as const;

const spanLabel = ({ since, slide }: CheckCard["span"]) =>
  since === slide ? `On slide ${slide + 1}` : `On slides ${since + 1} to ${slide + 1}`;

export function QuizCard({ card, active, onContinue, onSubmit, onSkip, onRetry, onDiscuss }: Props) {
  const [choice, setChoice] = useState<number | null>(null);
  const [text, setText] = useState("");
  const item = card.assignment?.items[0];
  const grade = card.assignment?.grades[0];
  const given = item ? card.assignment?.answers[item.id] : undefined;
  const options = item?.options ?? [];
  const open = card.status === "ready" && !grade;
  const answer: ItemSubmission | null = item?.kind === "mcq"
    ? choice === null ? null : { choice }
    : text.trim() ? { text: text.trim() } : null;

  const box = useRef<HTMLElement>(null);
  useSmoothHeight(box, `${card.status}:${grade?.verdict ?? ""}`);
  const latest = useRef({ answer, onSubmit });
  latest.current = { answer, onSubmit };
  useEffect(() => {
    if (!active || !open || item?.kind !== "mcq") return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const picked = Number(e.key) - 1;
      if (picked >= 0 && picked < options.length) {
        e.preventDefault();
        setChoice(picked);
      } else if (e.key === "Enter" && latest.current.answer && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        latest.current.onSubmit(latest.current.answer);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, open, item?.kind, options.length]);

  if (card.skipped) {
    return (
      <div className="quiz-skipped">
        Question skipped. <button type="button" className="link" onClick={() => onSkip(false)}>Answer it after all</button>
      </div>
    );
  }
  if (card.status === "writing") {
    return (
      <section ref={box} className="quiz" aria-busy="true" aria-label="Quiz question">
        <p className="quiz-writing" role="status"><span className="spinner" /> Writing you a question</p>
      </section>
    );
  }
  if (card.status === "failed" || !item) {
    return (
      <section ref={box} className="quiz" aria-label="Quiz question">
        <p className="error-text">That question couldn't be written. {card.error}</p>
        <div className="quiz-actions">
          <button type="button" className="btn compact" onClick={onRetry}>Try again</button>
          <button type="button" className="btn compact quiet" onClick={() => onSkip(true)}>Leave it</button>
        </div>
      </section>
    );
  }

  const chosen = grade ? given?.choice ?? null : choice;
  return (
    <section ref={box} data-from-top={open && active ? "" : undefined} className={grade ? `quiz done ${grade.verdict}` : "quiz"} aria-label="Quiz question">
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
                onClick={() => setChoice(i)}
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
        <p className="quiz-given">{given?.text}</p>
      ) : (
        <textarea
          className="field quiz-text" rows={3} value={text} disabled={!open} placeholder="A sentence or two, in your own words"
          aria-label="Your answer" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && answer) onSubmit(answer);
          }}
        />
      )}

      {grade && (
        <p className={`quiz-verdict ${grade.verdict}`} role="status">
          <strong>{VERDICT[grade.verdict]}</strong> {item.kind !== "mcq" && <RichText text={grade.feedback} />}
        </p>
      )}
      {card.error && <p className="error-text" role="alert"><IconAlertCircle size={14} /> {card.error}</p>}

      <div className="quiz-actions">
        {grade ? (
          <>
            {onContinue && <button type="button" className="btn compact primary" onClick={onContinue}>Next slide</button>}
            {grade.verdict !== "correct" && <button type="button" className="btn compact" onClick={onDiscuss}>Talk it through</button>}
          </>
        ) : (
          <>
            <button type="button" className="btn compact primary" disabled={!answer || !open} onClick={() => answer && onSubmit(answer)}>
              {card.status === "grading" ? "Checking" : "Check"}
            </button>
            <button type="button" className="btn compact quiet" disabled={!open} onClick={() => onSkip(true)}>Skip</button>
          </>
        )}
        <span className="quiz-span">{spanLabel(card.span)}</span>
      </div>
    </section>
  );
}
