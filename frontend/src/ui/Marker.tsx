// The signal behind an open question: one box per line of text, filled left to right once the words are there. The
// words turn dark when it is behind them (styles/ui.css), and back when the question is answered.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

interface Stroke { x: number; y: number; w: number; h: number }

const DRAWN_PX_PER_MS = 1.35;
const SHORTEST_MS = 220;
const DRY_MS = 600;

/** Boxes of the text, one per line, in coordinates of `origin`. */
function linesOf(text: HTMLElement, origin: DOMRect): Stroke[] {
  const lines: Stroke[] = [];
  for (const r of text.getClientRects()) {
    if (r.width < 1) continue;
    const box = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    const line = lines.find((l) => Math.min(l.y + l.h, box.y + box.h) - Math.max(l.y, box.y) > Math.min(l.h, box.h) / 2);
    if (!line) lines.push(box);
    else {
      const right = Math.max(line.x + line.w, box.x + box.w);
      const bottom = Math.max(line.y + line.h, box.y + box.h);
      line.x = Math.min(line.x, box.x);
      line.y = Math.min(line.y, box.y);
      line.w = right - line.x;
      line.h = bottom - line.y;
    }
  }
  return lines;
}

export function Marker({ on, wait = 0, children }: {
  on: boolean;
  /** Start drawing after this many ms, when the words are there to be marked. Negative: already drawn. */
  wait?: number;
  children: ReactNode;
}) {
  const text = useRef<HTMLSpanElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [wet, setWet] = useState(on); // still on the page: drawn, or drying
  const firstWait = useRef(wait).current;
  const [drawn, setDrawn] = useState(wait < 0);

  useEffect(() => {
    if (on) {
      setWet(true);
      return;
    }
    const dry = window.setTimeout(() => setWet(false), DRY_MS);
    return () => window.clearTimeout(dry);
  }, [on]);

  const measure = useCallback(() => {
    const block = text.current?.closest<HTMLElement>(".markable");
    if (!text.current || !block) return;
    const next = linesOf(text.current, block.getBoundingClientRect());
    setStrokes((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, []);
  useLayoutEffect(() => {
    if (wet) measure();
  });
  useEffect(() => {
    const block = text.current?.closest(".markable");
    if (!block || !wet) return;
    const observer = new ResizeObserver(measure);
    observer.observe(block);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [wet, measure]);

  // Drawn once. If the text wraps differently afterwards, the strokes just follow it.
  const strokeMs = (s: Stroke) => Math.max(SHORTEST_MS, s.w / DRAWN_PX_PER_MS);
  const total = Math.max(0, firstWait) + strokes.reduce((sum, s) => sum + strokeMs(s), 0);
  useEffect(() => {
    if (drawn || strokes.length === 0) return;
    const done = window.setTimeout(() => setDrawn(true), total + 40);
    return () => window.clearTimeout(done);
  }, [drawn, strokes.length, total]);

  let at = Math.max(0, firstWait);
  return (
    <>
      {wet && (
        <span className={`marker${on ? "" : " dry"}${drawn ? " drawn" : ""}`} aria-hidden="true">
          {strokes.map((s, i) => {
            const ms = strokeMs(s);
            const style = { left: s.x, top: s.y, width: s.w, height: s.h, "--at": `${Math.round(at)}ms`, "--for": `${Math.round(ms)}ms` } as CSSProperties;
            at += ms * 0.82; // the hand is already moving to the next line
            return <i key={i} className={`stroke s${i % 3}`} style={style} />;
          })}
        </span>
      )}
      <span ref={text}>{children}</span>
    </>
  );
}
