// How much of a topic is known: the number on its sculpture. The same rule as known_share in backend/curriculum/progress.py.

import type { Chapter } from "../api";

function ofChapter(c: Chapter): number {
  const passed = c.mastery_status === "mastered" ? c.mastery_score || 100 : 0, ideas = c.concepts ?? [];
  if (!ideas.length) return passed || c.mastery_score || 0;
  return Math.max(passed, ideas.reduce((sum, i) => sum + (i.attempts || i.score ? i.score : 0), 0) / ideas.length);
}

/** In percent. An idea nobody asked about counts as not known, so this climbs idea by idea. */
export const knownOf = (chapters: readonly Chapter[]): number => (chapters.length ? Math.round(chapters.reduce((sum, c) => sum + ofChapter(c), 0) / chapters.length) : 0);
