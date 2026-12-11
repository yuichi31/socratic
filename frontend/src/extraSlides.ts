// Pure helpers for extra slides: how an extra is labelled ("5a", "5b") and where it sits in the filmstrip
// (right after the deck slide it follows). No DOM or network access, so they run under vitest.

import type { ExtraSlideInfo } from "./api";

const LETTERS = 26;

/** The label of the ``n``th (0-based) extra after deck slide ``afterIndex`` (0-based): "5a", "5b", ... */
export function extraLabel(afterIndex: number, n: number): string {
  const parent = afterIndex + 1;
  return n < LETTERS ? `${parent}${String.fromCharCode(97 + n)}` : `${parent}.${n + 1}`;
}

/** The extras shown after deck slide ``index``, in the order they were made, with their labels. */
export function extrasAfter(
  extras: ExtraSlideInfo[],
  index: number,
): { extra: ExtraSlideInfo; label: string }[] {
  return extras
    .filter((e) => e.after_index === index)
    .map((extra, n) => ({ extra, label: extraLabel(index, n) }));
}

/** The filmstrip in order: each deck slide, followed by its extras. */
export type FilmstripEntry =
  | { kind: "deck"; index: number }
  | { kind: "extra"; extra: ExtraSlideInfo; label: string };

export function filmstripEntries(total: number, extras: ExtraSlideInfo[]): FilmstripEntry[] {
  const entries: FilmstripEntry[] = [];
  for (let i = 0; i < total; i++) {
    entries.push({ kind: "deck", index: i });
    for (const item of extrasAfter(extras, i)) entries.push({ kind: "extra", ...item });
  }
  return entries;
}

/** The newest extra made after deck slide ``index``, if any (the one a request just finished). */
export function newestExtraAfter(extras: ExtraSlideInfo[], index: number): ExtraSlideInfo | undefined {
  const after = extras.filter((e) => e.after_index === index);
  return after[after.length - 1];
}
