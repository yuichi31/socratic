// Every slide of a deck as a cell, under the slide in a lesson and at the foot of an offline lecture.

import type { Chapter } from "../api";

/** A chapter by its first and last slide. */
export interface Span { title: string; first: number; last: number }
export const spansOf = (chapters: readonly Chapter[]): Span[] => chapters.map((c) => ({ title: c.title, first: c.slide_range[0], last: c.slide_range[1] }));

const MOST_NUMBERS = 30; // more slides than this and the cells are too narrow for numbers

/** Every slide as a cell, in groups of one chapter. The arrow keys move along it, as everywhere in a lesson. */
export function SlideStrip({ chapters, index, total, onGo }: {
  chapters: readonly Span[]; index: number; total: number; onGo: (slide: number) => void;
}) {
  if (total <= 1) return null;
  const spans = chapters.length ? chapters : [{ title: "Slides", first: 0, last: total - 1 }];
  return (
    <nav className={total > MOST_NUMBERS ? "slide-strip tight" : "slide-strip"} aria-label="Slides">
      {spans.map((c) => (
        <span key={c.first} role="group" aria-label={c.title} title={c.title} style={{ flex: c.last - c.first + 1 }}>
          {Array.from({ length: c.last - c.first + 1 }, (_, n) => c.first + n).map((i) => (
            <button key={i} type="button" className="num" tabIndex={i === index ? 0 : -1} aria-label={`Slide ${i + 1}`} aria-current={i === index ? "step" : undefined} onClick={() => onGo(i)}>
              <span aria-hidden="true">{i + 1}</span>
            </button>
          ))}
        </span>
      ))}
    </nav>
  );
}
