/** What the student can do with a question besides answering it. */
export function QuestionActions({ attempt, tries, disabled, onHint, onExplain }: {
  /** Misses so far on this question. */
  attempt: number;
  tries: number;
  disabled: boolean;
  onHint: () => void;
  onExplain: () => void;
}) {
  const left = tries - attempt;
  return (
    <div className="question-actions">
      <button type="button" className="btn compact" disabled={disabled} onClick={onHint}>Hint</button>
      <button type="button" className="btn compact" disabled={disabled} onClick={onExplain}>Just explain it</button>
      {attempt > 0 && left > 0 && (
        <span className="muted small">{left === 1 ? "One more try before it's explained" : `${left} more tries before it's explained`}</span>
      )}
    </div>
  );
}
