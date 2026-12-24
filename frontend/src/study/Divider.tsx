// The draggable line between the slide and the conversation in the split layout. Double-click resets it.

import { useState, type PointerEvent } from "react";
import { DEFAULTS, SPLIT_MAX, SPLIT_MIN } from "../settings/schema";

interface Split {
  /** Width of the slide side, in percent: the saved one, or the one being dragged. */
  pct: number;
  onStart: () => void;
  onDrag: (pct: number) => void;
  onEnd: () => void;
  onReset: () => void;
}

export function useSplit(saved: number, save: (pct: number) => void): Split {
  const [dragged, setDragged] = useState<number | null>(null);
  return {
    pct: dragged ?? saved,
    onStart: () => setDragged(saved),
    onDrag: (pct) => setDragged((d) => (d === null ? null : Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, pct)))),
    onEnd: () => {
      if (dragged !== null) save(Math.round(dragged));
      setDragged(null);
    },
    onReset: () => save(DEFAULTS.splitPct),
  };
}

export function Divider({ onStart, onDrag, onEnd, onReset }: Split) {
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement?.getBoundingClientRect();
    if (box) onDrag(((e.clientX - box.left) / box.width) * 100);
  };
  return (
    <div
      className="divider" role="separator" aria-orientation="vertical" aria-label="Resize" title="Drag to resize, double-click to reset"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onStart(); }}
      onPointerMove={move} onPointerUp={onEnd} onPointerCancel={onEnd} onDoubleClick={onReset}
    />
  );
}
