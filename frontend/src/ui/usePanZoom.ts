// Moving around in a drawing that is bigger than its frame: drag to move, wheel or pinch to come closer, around the
// pointer. The drawing says how big it is; `look` says how it is moved and zoomed from "everything fits".

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { lessMotion } from "./motion";

export interface Box { x: number; y: number; w: number; h: number }
export interface Look { x: number; y: number; k: number }

const MIN_ZOOM = 0.5, MAX_ZOOM = 5;
const CLICK_PX = 5; // a pointer that travelled further was dragging
const GLIDE_MS = 1100;

export function usePanZoom(svg: RefObject<SVGSVGElement | null>, box: Box, onSize?: (fit: number, first: boolean) => void) {
  const [look, setLook] = useState<Look>({ x: 0, y: 0, k: 1 });
  const [fit, setFit] = useState(1); // screen pixels per unit when everything fits
  const latest = useRef(look);
  latest.current = look;
  const glide = useRef(0);
  const stop = () => cancelAnimationFrame(glide.current);

  const sized = useRef(onSize);
  sized.current = onSize;
  useEffect(() => {
    let first = true;
    const seen = new ResizeObserver(([e]) => {
      const all = Math.min(e.contentRect.width / box.w, e.contentRect.height / box.h);
      setFit(all);
      sized.current?.(all, first);
      first = false;
    });
    seen.observe(svg.current!);
    return () => seen.disconnect();
  }, [svg, box]);
  useEffect(() => stop, []);

  const zoom = (by: number, at = { x: box.x + box.w / 2, y: box.y + box.h / 2 }) => {
    stop();
    setLook((v) => {
      const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.k * by));
      return { k, x: at.x - ((at.x - v.x) * k) / v.k, y: at.y - ((at.y - v.y) * k) / v.k };
    });
  };
  /** Glide to a view. Any touch takes over. */
  const goTo = (to: Look) => {
    stop();
    if (lessMotion()) return setLook(to);
    const from = latest.current, start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - start) / GLIDE_MS), s = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      setLook({ x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s, k: from.k + (to.k - from.k) * s });
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };
  /** The view with a point of the drawing in the middle. */
  const around = (p: { x: number; y: number }, k: number): Look => ({ k, x: box.x + box.w / 2 - p.x * k, y: box.y + box.h / 2 - p.y * k });

  const unit = () => {
    const at = svg.current!.getBoundingClientRect();
    return { at, scale: Math.max(box.w / at.width, box.h / at.height) };
  };
  const place = (clientX: number, clientY: number) => {
    const { at, scale } = unit();
    return { x: box.x + box.w / 2 + (clientX - at.left - at.width / 2) * scale, y: box.y + box.h / 2 + (clientY - at.top - at.height / 2) * scale };
  };
  const wheel = useRef((e: WheelEvent) => void e);
  wheel.current = (e) => {
    e.preventDefault();
    zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016)), place(e.clientX, e.clientY));
  };
  useEffect(() => {
    const node = svg.current!;
    const onWheel = (e: WheelEvent) => wheel.current(e);
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [svg]);

  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const travelled = useRef(0);
  const up = (e: ReactPointerEvent) => void fingers.current.delete(e.pointerId);
  const handlers = {
    onPointerDown: (e: ReactPointerEvent) => {
      stop();
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      travelled.current = 0;
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const from = fingers.current.get(e.pointerId);
      if (!from) return;
      const to = { x: e.clientX, y: e.clientY }, other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
      travelled.current += Math.hypot(to.x - from.x, to.y - from.y);
      if (travelled.current >= CLICK_PX) svg.current!.setPointerCapture(e.pointerId);
      if (other) {
        const apart = (p: typeof to) => Math.hypot(p.x - other.x, p.y - other.y) || 1;
        zoom(apart(to) / apart(from), place((to.x + other.x) / 2, (to.y + other.y) / 2));
      } else if (travelled.current >= CLICK_PX) {
        const { scale } = unit();
        setLook((v) => ({ ...v, x: v.x + (to.x - from.x) * scale, y: v.y + (to.y - from.y) * scale }));
      }
      fingers.current.set(e.pointerId, to);
    },
    onPointerUp: up,
    onPointerCancel: up,
  };

  return {
    look, fit, zoom, goTo, around, handlers,
    showAll: () => goTo({ x: 0, y: 0, k: 1 }),
    /** Was the press a click, not the end of a drag? */
    clicked: () => travelled.current < CLICK_PX,
    transform: `translate(${look.x} ${look.y}) scale(${look.k})`,
  };
}

export type PanZoom = ReturnType<typeof usePanZoom>;
