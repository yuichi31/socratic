// A sculpture on the screen: it turns to the pointer, can be spun by hand, and changes when it is given another form.
// It is drawn only while something moves. What it does is in figure.ts, how it looks in marble.ts.

import { useEffect, useRef } from "react";
import { lessMotion } from "../ui/motion";
import { Figure } from "./figure";
import { socrates } from "./forms";
import { carveOut, frameTook } from "./marble";
import { stoneOf, type Stone } from "./paint";
import type { Radii } from "./slices";

const TILT = 0.17;
const WIDEST = 0.68; // in shares of its half height: no form goes further out than that
const GLANCE = 1.05; // the furthest it turns to look at the pointer
const DRIFT = 0.16; // how fast it turns by itself, in radians a second
const DRIFTS_S = 40; // and for how long after the last thing that happened
const SLOW_MS = 13; // a frame that takes longer than this is drawn with half the sides
const TAP_PX = 5;
const PX_PER_RAD = 95, FASTEST = 9; // turning it by hand
const WINDS_DOWN = 2.2; // how quickly a spin given by hand dies away, per second

export interface SculptureProps {
  form: Radii;
  /** How much of it is smooth, 0 to 1. */
  share?: number;
  /** Turns to the pointer, turns by itself, or stands as it is. */
  looks?: "pointer" | "round" | "still";
  /** Which way it faces at rest. */
  yaw?: number;
  /** Comes together slice by slice when it appears; false while it should be gone. */
  here?: boolean;
  arrives?: boolean;
  /** Half its height, in shares of the box's height, and where its middle is. */
  size?: number;
  middle?: [x: number, y: number];
  /** When this goes up, a turn runs through it. */
  cheers?: number;
  /** How strongly the sun behind it catches its edges. */
  sun?: number;
  className?: string;
}

export function Sculpture({ form, share = 1, looks = "round", yaw = 0.5, here = true, arrives = false, size = 0.46, middle = [0.5, 0.5], sun = 0, cheers = 0, className = "" }: SculptureProps) {
  const canvas = useRef<HTMLCanvasElement>(null), wake = useRef<() => void>(() => undefined);
  const figure = useRef<Figure | null>(null);
  if (!figure.current) {
    figure.current = new Figure();
    figure.current.yaw = figure.current.toYaw = yaw;
    figure.current.tilt = figure.current.toTilt = TILT;
    figure.current.show(form, share, true);
    if (arrives && !lessMotion()) figure.current.arrive(here);
  }
  const now = useRef({ looks, size, middle, sun });
  now.current = { looks, size, middle, sun };

  useEffect(() => {
    figure.current!.show(form, share, lessMotion());
    wake.current();
  }, [form, share]);
  const cheered = useRef(cheers);
  useEffect(() => {
    if (cheers > cheered.current && !lessMotion()) { figure.current!.spin(); wake.current(); }
    cheered.current = cheers;
  }, [cheers]);
  useEffect(() => wake.current(), [looks]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; if (!arrives) return; }
    if (lessMotion()) figure.current!.arrive(here, here ? 1 : 0); else figure.current!.arrive(here);
    wake.current();
  }, [here]); // eslint-disable-line react-hooks/exhaustive-deps -- how it arrives is decided once

  useEffect(() => {
    const el = canvas.current!, ctx = el.getContext("2d")!, f = figure.current!;
    let stone: Stone = stoneOf(document.body), frame = 0, last = 0, drifts = DRIFTS_S, w = 0, h = 0, slow = 0, step: 1 | 2 = 1, push = 0, seen = true;
    let held: { x: number; from: number; at: number; time: number; moved: number } | null = null;
    const draw = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1), { size: s, middle: [mx, my] } = now.current;
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) { el.width = Math.round(w * ratio); el.height = Math.round(h * ratio); }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      carveOut(ctx, el.width, el.height, ratio, f.now, stone, { yaw: f.yaw, tilt: f.tilt, x: w * mx, y: h * my, k: Math.min(h * s, (w * Math.min(mx, 1 - mx)) / WIDEST), turn: f.turn, lift: f.lift, solid: f.solid, front: f.front, step, sun: now.current.sun, eyes: f.partOf(socrates()) }, f.whole ? f.corners : undefined);
    };
    const tick = (time: number) => {
      frame = 0;
      const dt = Math.min(0.05, last ? (time - last) / 1000 : 0.016);
      if (last && !document.hidden) frameTook(time - last);
      last = time;
      const drifting = now.current.looks === "round" && drifts > 0 && !held && !lessMotion();
      if (drifting) { drifts -= dt; f.toYaw += DRIFT * dt; }
      if (!held && Math.abs(push) > 0.01) { push *= Math.exp(-dt * WINDS_DOWN); f.toYaw += push * dt; }
      const moved = f.step(dt);
      if (moved && w && h && seen) {
        const t0 = performance.now();
        draw();
        slow = slow * 0.9 + (performance.now() - t0) * 0.1;
        if (slow > SLOW_MS) step = 2;
      }
      if (moved || drifting || Math.abs(push) > 0.01) go(); else if (step === 2) { step = 1; draw(); } // at rest there is time for all of it
    };
    const go = () => { if (!frame && seen) frame = requestAnimationFrame(tick); };
    const start = () => { last = 0; go(); };
    wake.current = () => { drifts = DRIFTS_S; start(); };

    const box = new ResizeObserver(([e]) => { w = e.contentRect.width; h = e.contentRect.height; if (w && h) draw(); });
    box.observe(el);
    const view = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) start(); });
    view.observe(el);
    const look = new MutationObserver(() => { stone = stoneOf(document.body); if (w && h) draw(); }); // another look, other stone
    look.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-black", "data-tone", "data-contrast", "data-stone", "style"] });

    const onPointer = (e: PointerEvent) => {
      if (held) {
        const fast = (e.clientX - held.at) / PX_PER_RAD / Math.max(0.004, (e.timeStamp - held.time) / 1000);
        push = Math.max(-FASTEST, Math.min(FASTEST, push * 0.7 + fast * 0.3));
        Object.assign(held, { at: e.clientX, time: e.timeStamp, moved: Math.max(held.moved, Math.abs(e.clientX - held.x)) });
        f.toYaw = held.from + (e.clientX - held.x) / PX_PER_RAD;
        start();
        return;
      }
      if (now.current.looks !== "pointer" || e.pointerType !== "mouse" || lessMotion()) return;
      const r = el.getBoundingClientRect(), x = e.clientX - (r.left + r.width * now.current.middle[0]), y = e.clientY - (r.top + r.height * 0.35);
      f.toYaw = Math.max(-GLANCE, Math.min(GLANCE, (x / window.innerWidth) * 2.3));
      f.toTilt = TILT + Math.max(-0.1, Math.min(0.14, (y / window.innerHeight) * 0.24));
      start();
    };
    const onDown = (e: PointerEvent) => { if (e.button) return; el.setPointerCapture(e.pointerId); held = { x: e.clientX, from: f.toYaw, at: e.clientX, time: e.timeStamp, moved: 0 }; push = 0; };
    const onUp = () => { if (held && held.moved < TAP_PX && !lessMotion()) { f.spin(); push = 0; } held = null; wake.current(); };
    window.addEventListener("pointermove", onPointer);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    start();
    return () => {
      cancelAnimationFrame(frame);
      box.disconnect(); view.disconnect(); look.disconnect();
      window.removeEventListener("pointermove", onPointer);
      wake.current = () => undefined;
    };
  }, []);

  return <canvas ref={canvas} className={className ? `sculpture ${className}` : "sculpture"} aria-hidden="true" />;
}
