// Every slide of a deck as a cell, under the slide in a lesson and at the foot of an offline lecture.

import { useRef, useState, type CSSProperties } from "react";
import type { Chapter } from "../api";
import { useGlideTo, useResized } from "../ui/glide";

/** A chapter by its first and last slide. */
export interface Span { title: string; first: number; last: number }
export const spansOf = (chapters: readonly Chapter[]): Span[] => chapters.map((c) => ({ title: c.title, first: c.slide_range[0], last: c.slide_range[1] }));

const NUMBER_PX = 28; // a number needs this much to be hit; with less for each, slides are short bars

/** Every slide as a cell, in groups of one chapter. The arrow keys move along it, as everywhere in a lesson. */
export function SlideStrip({ chapters, index, total, onGo }: {
  chapters: readonly Span[]; index: number; total: number; onGo: (slide: number) => void;
}) {
  const box = useRef<HTMLElement>(null), [tight, setTight] = useState(false);
  const piece = useGlideTo(box, "[aria-current]", `${index}/${total}/${chapters.length}/${tight}`);
  useResized(box, (width) => setTight(width / total < NUMBER_PX));
  if (total <= 1) return null;
  const spans = chapters.length ? chapters : [{ title: "Slides", first: 0, last: total - 1 }];
  return (
    <nav ref={box} className={tight ? "slide-strip tight" : "slide-strip"} aria-label="Slides" style={{ "--slides": total } as CSSProperties}>
      <i className="glide here" ref={piece} aria-hidden="true" />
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
