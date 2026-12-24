// Which words of a tutor's reply are new, so they can appear one after another like ink, and only once: a
// reply that is already on the page stays put when the layout changes or a sentence moves to another line.

import { segments, type Segment } from "./segments";

const STAGGER_MS = 34;
const LONGEST_MS = 1500; // a long passage doesn't make anyone wait for its end

export interface Piece {
  kind: Segment["kind"] | "space";
  text: string;
  /** Position among the words of this text; spaces have none. */
  word: number | null;
}

/** Split into words and spaces; code, bold text and formulas count as one word each. */
export function pieces(text: string): Piece[] {
  let word = 0;
  return segments(text).flatMap((s): Piece[] => {
    if (s.kind !== "text") return [{ ...s, word: word++ }];
    return s.text.split(/(\s+)/).filter(Boolean).map((t) => (/^\s/.test(t) ? { kind: "space", text: t, word: null } : { kind: "text", text: t, word: word++ }));
  });
}

export const countWords = (text: string) => pieces(text).filter((p) => p.word !== null).length;

/** When each new word appears, in ms: words from `seen` on, evenly spaced. */
export function delays(total: number, seen: number): Map<number, number> {
  const fresh = Math.max(0, total - seen);
  const gap = Math.min(STAGGER_MS, LONGEST_MS / Math.max(1, fresh));
  return new Map(Array.from({ length: fresh }, (_, i) => [seen + i, Math.round(i * gap)]));
}

/** Sentences arrive faster than they are written out: each waits for the one before it, within reason. */
const LONGEST_WAIT_MS = 1400;
const writingUntil = new Map<string, number>();
export function queue(id: string, times: Map<number, number>, now: number): Map<number, number> {
  if (times.size === 0) return times;
  const wait = Math.min(LONGEST_WAIT_MS, Math.max(0, (writingUntil.get(id) ?? 0) - now));
  const queued = new Map([...times].map(([word, ms]) => [word, Math.round(ms + wait)]));
  writingUntil.set(id, now + Math.max(...queued.values()) + STAGGER_MS * 3); // a breath between sentences
  return queued;
}

const shown = new Map<string, number>();
/** How many words of this reply have been on the page. */
export const wordsShown = (id: string) => shown.get(id) ?? 0;
export const markShown = (id: string, words: number) => void (words > wordsShown(id) && shown.set(id, words));
