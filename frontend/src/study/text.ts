// Names for things on screen, derived from what the server stores. Pure; tested in text.test.ts.

import type { Chapter } from "../api";

const MAX_HEADLINE = 90;

/** A slide's headline from its text. Generated slides open with a small label line in capitals: skip it. */
export function slideHeadline(text: string | undefined): string {
  const lines = (text ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const isLabel = (l: string) => l === l.toUpperCase() && /[A-Z]{3}/.test(l);
  const line = lines.find((l) => !isLabel(l) && /[a-zA-Z]/.test(l)) ?? lines[0] ?? "";
  return line.length > MAX_HEADLINE ? `${line.slice(0, MAX_HEADLINE - 1).trimEnd()}…` : line;
}

/** Uploads named by a camera or a timestamp have no title worth showing. */
export function topicTitle(title: string): string {
  const clean = title.trim();
  return !clean || /^[\d\s_-]+$/.test(clean) ? "Untitled deck" : clean;
}

export function chapterAt(chapters: readonly Chapter[], slide: number): Chapter | undefined {
  return chapters.find((c) => slide >= c.slide_range[0] && slide <= c.slide_range[1]);
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One, two and three. */
export const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

const DAY_MS = 86_400_000;
/** How long ago, in the words people use. */
export function ago(when: string | null | undefined, now = Date.now()): string {
  const days = when ? Math.floor((now - Date.parse(when)) / DAY_MS) : NaN;
  if (!(days >= 0)) return "a while ago";
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return days < 60 ? `${Math.round(days / 7)} weeks ago` : `${Math.round(days / 30)} months ago`;
}
