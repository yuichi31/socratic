// When a quiz card is due in the conversation. Pure rules; tested in quickChecks.test.ts.

import type { Chapter } from "../api";
import type { QuizKind } from "../settings/schema";

export interface Span {
  since: number;
  slide: number;
}

const chapterOf = (slide: number, chapters: readonly Pick<Chapter, "slide_range">[]) =>
  chapters.find((c) => slide >= c.slide_range[0] && slide <= c.slide_range[1]);

/**
 * The slides the next card should cover, or null while it's too early. A card follows `every` taught slides
 * of one chapter, or fewer when the chapter ends, so no card mixes two chapters.
 */
export function dueSpan(
  taught: ReadonlySet<number>, asked: ReadonlySet<number>, latest: number, every: number,
  chapters: readonly Pick<Chapter, "slide_range">[],
): Span | null {
  if (!taught.has(latest) || asked.has(latest)) return null;
  const chapter = chapterOf(latest, chapters);
  const fresh = [...taught]
    .filter((s) => s <= latest && !asked.has(s) && chapterOf(s, chapters) === chapter)
    .sort((a, b) => a - b);
  const chapterEnds = chapter !== undefined && latest === chapter.slide_range[1];
  if (fresh.length < every && !chapterEnds) return null;
  return { since: fresh[0], slide: latest };
}

/** "Both" alternates, starting with the quicker kind. */
export function kindFor(setting: QuizKind, count: number): "mcq" | "short_answer" {
  if (setting === "mixed") return count % 2 === 0 ? "mcq" : "short_answer";
  return setting;
}
