// Pick a sculpture by its picture (world/shapes.webp, drawn by scripts/draw_shapes.py).

import type { CSSProperties, KeyboardEvent } from "react";
import { placeOf, type Shape } from "../world/shapes";

const IN_A_ROW = 8; // of the picture

export function ShapePicture({ id }: { id: string }) {
  return <i className="shape-pic" aria-hidden="true" style={{ "--x": placeOf(id) % IN_A_ROW, "--y": Math.floor(placeOf(id) / IN_A_ROW) } as CSSProperties} />;
}

/** The same keys as every other choice: arrows go from one to the next. */
export function onArrows(e: KeyboardEvent<HTMLElement>): void {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], all = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")], at = all.indexOf(e.target as HTMLElement);
  if (!by || at < 0) return;
  e.preventDefault();
  e.stopPropagation();
  const next = all[(at + by + all.length) % all.length];
  next.focus();
  next.click();
}

export function ShapePicker({ labelledBy, label, shapes, value, none, onPick }: {
  labelledBy?: string; label?: string; shapes: readonly Shape[]; value: string;
  /** What it says for no shape at all. */
  none?: Shape;
  onPick: (id: string) => void;
}) {
  const some = value === none?.id || shapes.some((s) => s.id === value);
  return (
    <div className="shapes" role="radiogroup" aria-labelledby={labelledBy} aria-label={label} onKeyDown={onArrows}>
      {[...shapes, ...(none ? [none] : [])].map((s, i) => (
        <button key={s.id} type="button" role="radio" aria-checked={value === s.id} aria-label={s.name} title={s.name} tabIndex={value === s.id || (!some && i === 0) ? 0 : -1} onClick={() => onPick(s.id)}>
          {s === none ? <span>{s.name}</span> : <ShapePicture id={s.id} />}
        </button>
      ))}
    </div>
  );
}
