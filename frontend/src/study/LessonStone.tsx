// The sculpture of the topic, under the slide where there is room for it. It gets smoother as you get things right, and
// a turn runs through it when you do; while the tutor thinks, it turns.

import type { Chapter } from "../api";
import { Pedestal } from "../sculpt/Pedestal";
import { Rolling } from "../ui/Rolling";

const STATUS_SCORE = { mastered: 100, in_progress: 55, not_started: 0 } as const; // as backend/api/projects.py counts it

/** How much of a topic is known, in percent. */
export function knownOf(chapters: readonly Chapter[]): number {
  return chapters.length ? Math.round(chapters.reduce((sum, c) => sum + (c.mastery_score || STATUS_SCORE[c.mastery_status]), 0) / chapters.length) : 0;
}

export function LessonStone({ title, score, right, thinking }: {
  title: string; /** How much is known, in percent. */ score: number;
  /** How many answers were right so far. */
  right: number;
  thinking: boolean;
}) {
  return (
    <div className="lesson-stone">
      <Pedestal of={{ title }} share={score / 100} up={0.42} looks={thinking ? "round" : "pointer"} cheers={right} size={0.47} />
      <p><span className="big-number"><Rolling value={score} /><small>%</small></span><span>known</span></p>
    </div>
  );
}
