// References in the margin. Plato is cited by page and letter (Meno 82b); a lesson by slide and letter: 3a is the
// first thing said on slide 3. Going back to a slide goes on with its letters. Pure; tested in refs.test.ts.

import type { TranscriptEntry } from "../session/transcript";

/** 0 is a, 25 is z, 26 is aa. */
export function letter(n: number): string {
  const tail = String.fromCharCode(97 + (n % 26));
  return n < 26 ? tail : letter(Math.floor(n / 26) - 1) + tail;
}

/** Entry id to reference. Slides themselves and stage directions have none. */
export function marginRefs(entries: readonly TranscriptEntry[]): Map<string, string> {
  const refs = new Map<string, string>(), said = new Map<number, number>();
  let slide = 0;
  for (const e of entries) {
    if (e.role === "slide") { slide = e.slideIndex ?? slide; continue; }
    if (e.role === "aside") continue;
    const n = said.get(slide) ?? 0;
    said.set(slide, n + 1);
    refs.set(e.id, `${slide + 1}${letter(n)}`);
  }
  return refs;
}

const QUOTE_WORDS = 9;
/** The start of a message about something said earlier. It quotes the words: the tutor doesn't see the margin. */
export function askAboutLine(text: string): string {
  const words = text.replace(/[*_`#$]/g, "").replace(/\s+/g, " ").trim().split(" ");
  return `About “${words.slice(0, QUOTE_WORDS).join(" ")}${words.length > QUOTE_WORDS ? "…" : ""}”: `;
}
