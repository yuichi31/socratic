// One quiz question as a card in the conversation: choose or write, check, see why.

import { useRef, useState } from "react";
import type { ItemSubmission } from "../api";
import { IconAlertCircle } from "../components/Icons";
import { useSmoothHeight } from "../ui/motion";
import { answered, QuizItem } from "./QuizItem";
import { PUPIL } from "./commands";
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
  /** You got it: now teach it to someone. */
  onTeach?: () => void;
}

const spanLabel = ({ since, slide }: CheckCard["span"]) =>
  since === slide ? `On slide ${slide + 1}` : `On slides ${since + 1} to ${slide + 1}`;

export function QuizCard({ card, active, onContinue, onSubmit, onSkip, onRetry, onDiscuss, onTeach }: Props) {
  const [answer, setAnswer] = useState<ItemSubmission>();
  const item = card.assignment?.items[0];
  const grade = card.assignment?.grades[0];
  const open = card.status === "ready" && !grade;
  const box = useRef<HTMLElement>(null);
  useSmoothHeight(box, `${card.status}:${grade?.verdict ?? ""}`);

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

  const ready = answered(item, answer);
  const submit = () => {
    if (ready && answer) onSubmit(item.kind === "mcq" ? answer : { text: answer.text?.trim() });
  };
  return (
    <section ref={box} data-from-top={open && active ? "" : undefined} className={grade ? `quiz done ${grade.verdict}` : "quiz"} aria-label="Quiz question">
      <QuizItem
        item={item} answer={grade ? card.assignment?.answers[item.id] : answer} onAnswer={setAnswer} grade={grade} open={open}
        keys={active} onEnter={submit}
      />
      {card.error && <p className="error-text" role="alert"><IconAlertCircle size={14} /> {card.error}</p>}

      <div className="quiz-actions">
        {grade ? (
          <>
            {onContinue && <button type="button" className="btn compact primary" onClick={onContinue}>Next slide</button>}
            {grade.verdict === "correct" && onTeach && <button type="button" className="btn compact" onClick={onTeach}>Teach it to {PUPIL}</button>}
            {grade.verdict !== "correct" && <button type="button" className="btn compact" onClick={onDiscuss}>Talk it through</button>}
          </>
        ) : (
          <>
            <button type="button" className="btn compact primary" disabled={!ready || !open} onClick={submit}>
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
