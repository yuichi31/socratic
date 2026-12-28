// The end of a sitting: what the student worked out, what is still open, and the one useful next step.

import type { Misconception, PublicAssignment, SkillRef } from "../api";
import type { AskedQuestion } from "../session/transcript";
import { RichText } from "../text/RichText";
import { Dialog } from "../ui/controls";
import { gapName, gapText } from "./OutlinePanel";
import { plural } from "./text";

export interface Sitting {
  minutes: number;
  slides: number;
  questions: AskedQuestion[];
  checks: PublicAssignment[]; // graded quick checks from this sitting
  gaps: Misconception[]; // opened or still open
  dueCards: number;
}

const MAX_SHOWN = 4;

export function summaryLine(s: Sitting): string {
  const parts = [plural(Math.max(1, s.minutes), "minute"), plural(s.slides, "slide")];
  const answered = s.questions.length + s.checks.length;
  if (answered) parts.push(`${plural(answered, "question")} answered`);
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}.`;
}

export function WrapUp({ sitting: s, skill, onTree, onReview, onWorkOnGap, onLeave, onClose }: {
  sitting: Sitting; skill?: SkillRef | null; onTree?: (at: string) => void; onReview?: () => void; onWorkOnGap?: (gap: Misconception) => void; onLeave: () => void; onClose: () => void;
}) {
  const right = [
    ...s.questions.filter((q) => q.outcome === "correct").map((q) => q.question),
    ...s.checks.filter((c) => (c.score ?? 0) >= 0.8).map((c) => c.items[0].prompt),
  ];
  return (
    <Dialog title="That's a good place to stop" onClose={onClose}>
      <p className="wrap-line">{summaryLine(s)}</p>
      {right.length > 0 ? (
        <section className="panel-section">
          <h3>You worked out</h3>
          <ul className="worked-out">{right.slice(-MAX_SHOWN).map((q) => <li key={q}><RichText text={q} /></li>)}</ul>
          {right.length > MAX_SHOWN && <p className="muted small">and {right.length - MAX_SHOWN} more</p>}
        </section>
      ) : s.questions.length + s.checks.length > 0 ? null : (
        <p className="muted">No questions answered yet. One is enough to make it stick.</p>
      )}
      {s.gaps.length > 0 && (
        <section className="panel-section">
          <h3>Still open</h3>
          <ul className="gaps">
            {s.gaps.slice(-2).map((g) => (
              <li key={g.id}>
                {gapName(g) && <strong>{gapName(g)}</strong>}
                <p>{gapText(g.description)}</p>
                {onWorkOnGap && <button type="button" className="btn compact" onClick={() => onWorkOnGap(g)}>Work on it now</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn quiet" onClick={onClose}>Keep going</button>
        {onReview && s.dueCards > 0 && <button type="button" className="btn" onClick={onReview}>Review {plural(s.dueCards, "card")}</button>}
        {skill && onTree ? (
          <>
            <button type="button" className="btn" onClick={() => onTree(skill.tree_id)}>Back to the tree</button>
            <button type="button" className="btn primary" data-autofocus onClick={() => onTree(`${skill.tree_id}/${skill.skill_id}/test`)}>Test me on it</button>
          </>
        ) : <button type="button" className="btn primary" data-autofocus onClick={onLeave}>Done for now</button>}
      </div>
    </Dialog>
  );
}
