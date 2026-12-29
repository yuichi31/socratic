// One soft highlight that moves between things instead of blinking from one to the next: under the row the pointer is
// on, under the slide you are on. The piece itself is an <i class="glide"> in the box, styled in styles/motion.css.

import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react";

/** Puts a piece under something in its box. The first time, and when asked to, it is simply there. */
function put(piece: HTMLElement | null, under: HTMLElement | null, still: boolean): void {
  if (!piece) return;
  if (!under) { delete piece.dataset.on; return; }
  const box = piece.offsetParent?.getBoundingClientRect(), at = under.getBoundingClientRect();
  if (!box) return;
  const scroll = piece.offsetParent as HTMLElement, first = still || piece.dataset.on === undefined;
  if (first) piece.style.transition = "none";
  piece.style.width = `${at.width}px`;
  piece.style.height = `${at.height}px`;
  piece.style.transform = `translate(${at.left - box.left + scroll.scrollLeft}px, ${at.top - box.top + scroll.scrollTop}px)`;
  if (first) { void piece.offsetWidth; piece.style.transition = ""; }
  piece.dataset.on = "";
}

/** Follows the pointer over the rows in `box`, and goes back to the row matching `rest` when the pointer leaves. */
export function useHoverGlide(box: RefObject<HTMLElement | null>, rows: string, rest: string, value: unknown) {
  const piece = useRef<HTMLElement>(null), over = useRef<HTMLElement | null>(null);
  const settle = useCallback((still: boolean) => {
    if (over.current?.isConnected) { put(piece.current, over.current, still); return; }
    put(piece.current, box.current?.querySelector<HTMLElement>(rest) ?? null, still);
    if (piece.current?.dataset.on !== undefined) piece.current.dataset.on = "rest";
  }, [box, rest]);
  useLayoutEffect(() => settle(false), [settle, value]);
  useResized(box, () => settle(true));
  const on = {
    onPointerOver: useCallback((e: PointerEvent) => {
      const row = e.pointerType === "mouse" && (e.target as HTMLElement).closest<HTMLElement>(rows);
      if (!row) return;
      over.current = row;
      put(piece.current, row, false);
    }, [rows]),
    onPointerLeave: useCallback(() => { over.current = null; settle(false); }, [settle]),
  };
  return { piece, on };
}

/** Stays under the one element in `box` that matches, and moves there when `value` changes. */
export function useGlideTo(box: RefObject<HTMLElement | null>, match: string, value: unknown) {
  const piece = useRef<HTMLElement>(null);
  useLayoutEffect(() => put(piece.current, box.current?.querySelector<HTMLElement>(match) ?? null, false), [box, match, value]);
  useResized(box, () => put(piece.current, box.current?.querySelector<HTMLElement>(match) ?? null, true));
  return piece;
}

/** Calls back when the box changes size, so what lies in it can be put right without a journey. */
export function useResized(box: RefObject<HTMLElement | null>, again: (width: number) => void) {
  const latest = useRef(again), watched = useRef<{ box: HTMLElement; observer: ResizeObserver } | null>(null);
  latest.current = again;
  // On every render, because the box may come later than the component, or be another one.
  useLayoutEffect(() => {
    if (box.current === (watched.current?.box ?? null)) return;
    watched.current?.observer.disconnect();
    watched.current = null;
    if (!box.current) return;
    const observer = new ResizeObserver(([e]) => latest.current(e.contentRect.width));
    observer.observe(box.current);
    watched.current = { box: box.current, observer };
  });
  useEffect(() => () => { watched.current?.observer.disconnect(); watched.current = null; }, []);
}
