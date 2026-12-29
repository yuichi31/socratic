// How things move. Timings and curves are tokens in styles/tokens.css; this file holds the four moves CSS
// can't make alone: changing screens as one shot, leaving, following a growing thread, and resizing.
//
// Everything here does nothing but the plain change when the student (or their system) asked for less motion.

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

export function lessMotion(): boolean {
  return document.documentElement.hasAttribute("data-calm") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** What is changing. styles/motion.css decides which parts travel and which fade, from :root[data-move]. */
export type Move = "layout" | "look" | "lesson" | "home" | "step";

const WAIT_STEP_MS = 16;
const WAIT_MAX_MS = 700;

/** Change the screen as one continuous shot: parts that exist before and after travel to their new place.
 *  `until` holds the first frame back (briefly) until the new screen has something to show. */
export function moveTo(move: Move, change: () => void, until?: () => boolean): void {
  if (!document.startViewTransition || document.hidden || lessMotion()) {
    change();
    return;
  }
  const root = document.documentElement;
  root.dataset.move = move;
  const shot = document.startViewTransition(async () => {
    flushSync(change);
    for (let waited = 0; until && !until() && waited < WAIT_MAX_MS; waited += WAIT_STEP_MS) {
      await new Promise((done) => setTimeout(done, WAIT_STEP_MS)); // animation frames are paused in here
    }
  });
  shot.ready.then(() => { if ((move === "lesson" || move === "home") && !root.hasAttribute("data-room")) slide(root); }).catch(() => undefined); // skipped: a newer move took over, or two parts claimed one name
  shot.finished.catch(() => undefined).finally(() => {
    if (current !== shot) return;
    delete root.dataset.move;
    // Entrances were held at their end during the shot (styles/motion.css); keep them there.
    const arrived = move === "layout" || move === "look" ? document.getAnimations() : document.querySelector(".slide-img")?.getAnimations() ?? [];
    for (const a of arrived) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
  });
  current = shot;
}
let current: ViewTransition | null = null;

const SLATS = 9, SLATS_MS = 820, SLATS_TRAIL = 0.55; // like the rows of planes on a sculpture; the last sets off this much later
const FRAMES = 24;
/** The new screen comes in as slats that open one after the other from the bottom, the way the sculptures come together. */
function slide(root: HTMLElement): void {
  const frame = (t: number) => {
    const points: string[] = [];
    for (let k = 0; k < SLATS; k++) { // down along the left edge, out and back for every slat
      const own = Math.min(1, Math.max(0, t * (1 + SLATS_TRAIL) - ((SLATS - 1 - k) / (SLATS - 1)) * SLATS_TRAIL)), open = 1 - Math.pow(1 - own, 3.4), foot = ((k + 1) * 100) / SLATS, head = foot - (100 / SLATS) * open;
      points.push(`0% ${head}%`, `100% ${head}%`, `100% ${foot}%`, `0% ${foot}%`);
    }
    return `polygon(${points.join(",")})`;
  };
  root.animate({ clipPath: Array.from({ length: FRAMES + 1 }, (_, i) => frame(i / FRAMES)) }, { duration: SLATS_MS * (root.dataset.motion === "quick" ? 0.55 : 1), fill: "both", pseudoElement: "::view-transition-new(root)" });
}

const LEAVE_MAX_MS = 1200;

/** Let an element leave instead of vanish: when React removes it, a lifeless copy with the class "leaving"
 *  takes its place, plays its exit animation from the stylesheet, and goes. */
export function useLeaving<T extends HTMLElement>(ref: RefObject<T | null>): void {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const parent = node.parentElement;
    node.dataset.fresh = "";
    const settled = window.setTimeout(() => delete node.dataset.fresh, 0);
    return () => {
      window.clearTimeout(settled);
      if (!parent || lessMotion() || document.documentElement.dataset.move) return;
      const next = node.nextSibling;
      const scrolls = [...node.querySelectorAll("*")].flatMap((el, i) => (el.scrollTop ? [[i, el.scrollTop] as const] : []));
      queueMicrotask(() => {
        if (node.isConnected || !parent.isConnected) return; // still there (StrictMode), or everything went at once
        const kind = node.classList[0];
        const taken = kind === "sheet" // the settings live outside the lesson, but they are the same place on screen
          ? document.querySelector<HTMLElement>(".sheet[data-fresh]")
          : parent.querySelector<HTMLElement>(`:scope > .${kind}[data-fresh]`);
        if (taken) taken.classList.add("taking-over"); // one panel replaced another: no need to slide twice
        for (const old of parent.querySelectorAll(`:scope > .${kind}.leaving`)) old.remove();
        if (taken && kind === "sheet") return;
        const ghost = node.cloneNode(true) as HTMLElement;
        for (const el of [ghost, ...ghost.querySelectorAll("[id]")]) el.removeAttribute("id");
        ghost.classList.remove("taking-over");
        ghost.classList.add("leaving");
        ghost.setAttribute("aria-hidden", "true");
        ghost.inert = true;
        parent.insertBefore(ghost, next?.parentNode === parent ? next : null);
        const inside = ghost.querySelectorAll("*");
        for (const [i, top] of scrolls) if (inside[i]) inside[i].scrollTop = top;
        const gone = () => ghost.remove();
        ghost.addEventListener("animationend", (e) => e.target === ghost && gone());
        window.setTimeout(gone, LEAVE_MAX_MS);
      });
    };
  }, [ref]);
}

/** Resize smoothly when the content of a box changes (a question is written, an answer is explained). */
export function useSmoothHeight<T extends HTMLElement>(ref: RefObject<T | null>, watch: unknown): void {
  const before = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const height = el.offsetHeight;
    const was = before.current;
    before.current = height;
    if (was === null || was === height || lessMotion() || document.documentElement.dataset.move) return;
    el.animate([{ height: `${was}px`, overflow: "clip" }, { height: `${height}px`, overflow: "clip" }],
      { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }, [ref, watch]);
}

const HAND_MS = 700;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
const FOLLOW_MS = 150; // time to close about two thirds of the distance

/** Where the end is: the bottom, but never past the top of something that must be read from its start. */
function endOf(el: HTMLElement): number {
  const bottom = el.scrollHeight - el.clientHeight;
  const hold = el.querySelector<HTMLElement>("[data-from-top]");
  if (!hold) return bottom;
  const top = el.scrollTop + hold.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
  return Math.max(0, Math.min(bottom, top));
}

/** Keep a scrolling box at its end while it grows, gliding rather than jumping. Any scroll by hand stops it. */
export function useFollowEnd(ref: RefObject<HTMLElement | null>) {
  const frame = useRef(0);
  const touched = useRef(-Infinity);
  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, []);
  const toEnd = useCallback((glide: boolean) => {
    const el = ref.current;
    if (!el) return;
    if (!glide || lessMotion() || document.hidden || document.documentElement.dataset.move) {
      stop();
      el.scrollTop = endOf(el);
      return;
    }
    if (frame.current) return; // already on its way; it aims at the end as it is now, every frame
    let at = el.scrollTop;
    let last: number | null = null;
    const step = (now: number) => {
      const end = endOf(el);
      const passed = last === null ? 16 : Math.min(50, Math.max(0, now - last)); // a frame can come late, or with an old clock
      at += (end - at) * (1 - Math.exp(-passed / FOLLOW_MS));
      last = now;
      el.scrollTop = at;
      if (Math.abs(end - at) < 0.5) {
        el.scrollTop = end;
        frame.current = 0;
      } else {
        frame.current = requestAnimationFrame(step);
      }
    };
    frame.current = requestAnimationFrame(step);
  }, [ref, stop]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const byHand = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    const onHand = (e: Event) => {
      if (e.type === "pointerdown" && e.target !== el) return; // a button inside it, not its scrollbar
      if (e instanceof KeyboardEvent && !SCROLL_KEYS.has(e.key)) return;
      touched.current = performance.now();
      stop();
    };
    for (const type of byHand) el.addEventListener(type, onHand, { passive: true });
    return () => {
      stop();
      for (const type of byHand) el.removeEventListener(type, onHand);
    };
  }, [ref, stop]);

  /** Is this scroll event the student's doing? A drag or a fling goes on, so each one keeps the next alive. */
  const byStudent = useCallback(() => {
    const now = performance.now();
    if (now - touched.current > HAND_MS) return false;
    touched.current = now;
    return true;
  }, []);
  return { toEnd, byStudent };
}
