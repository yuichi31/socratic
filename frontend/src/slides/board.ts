// The surface a figure is drawn on: an SVG layer for shapes and an HTML layer for words, so labels can hold maths
// and wrap, and their real size is known before they are placed. It also remembers what is already taken (so labels
// keep out of each other's way) and in which order things appear.

import { rich, type Values } from "./rich";
import type { Num, Rich, Tone } from "./types";

const NS = "http://www.w3.org/2000/svg";
export interface Box { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

export const tone = (t: Tone | undefined, fallback: Tone = "ink") => `var(--s-${t ?? fallback})`;
export const wash = (t: Tone | undefined, fallback: Tone = "grey") => `var(--s-${t ?? fallback}-wash)`;
/** Series take these in turn when the author gave no colour. */
export const SERIES: Tone[] = ["blue", "red", "green", "amber", "violet", "grey"];

interface ShapeStyle {
  stroke?: string; width?: number; fill?: string; dash?: string; opacity?: number; cap?: "round" | "butt"; clip?: string;
  /** Appears by being drawn along its length instead of fading in. */
  draw?: boolean;
  /** Names it as something the tutor can point at. */
  part?: string;
  /** Doesn't take part in the entrance: it is there from the start. */
  still?: boolean;
}
export interface LabelStyle {
  size?: number; weight?: number; tone?: Tone | "muted"; serif?: boolean; italic?: boolean; mono?: boolean;
  /** Which point of the label (x, y) is. */
  h?: "left" | "middle" | "right"; v?: "top" | "middle" | "bottom";
  max?: number; min?: number; part?: string; align?: "left" | "center" | "right"; line?: number;
  /** A paper-coloured edge, for labels that sit on lines. */
  halo?: boolean;
  /** Keep the space free for later labels. */
  hold?: boolean;
  still?: boolean;
}

let ids = 0;

export class Board {
  readonly el: HTMLDivElement;
  readonly svg: SVGSVGElement;
  readonly taken: Box[] = [];
  private order = 0;
  /** Set by a figure whose labels no longer have the room they need, so it isn't enlarged this far. */
  cramped = false;
  /** Without ticks and grid: the picture on a title slide. */
  bare = false;
  /** The part of the height the figure really used; the slide is composed around that. */
  used: number;

  constructor(readonly w: number, readonly h: number, readonly values: Values) {
    this.el = document.createElement("div");
    this.el.className = "s-board";
    this.svg = this.make("svg");
    this.el.appendChild(this.svg);
    this.used = h;
    this.size(w, h);
  }

  size(w: number, h: number): void {
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    this.svg.setAttribute("width", String(w));
    this.svg.setAttribute("height", String(h));
  }

  private make<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number | undefined> = {}): SVGElementTagNameMap[K] {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined) node.setAttribute(k, String(v));
    return node;
  }

  num(v: Num): number {
    return this.values.formulas.value(v, this.values.scope);
  }

  /** What is drawn from here on appears after everything before it. */
  next(steps = 1): void {
    this.order += steps;
  }

  private place<T extends SVGElement | HTMLElement>(node: T, style: { draw?: boolean; part?: string; still?: boolean }): T {
    if (style.part) node.setAttribute("data-anchor", style.part);
    if (!style.still) {
      node.classList.add(style.draw ? "b-draw" : "b-in");
      node.style.setProperty("--at", String(this.order));
    }
    return node;
  }

  private shape<T extends SVGElement>(node: T, s: ShapeStyle): T {
    node.setAttribute("fill", s.fill ?? "none");
    if (s.stroke) {
      node.setAttribute("stroke", s.stroke);
      node.setAttribute("stroke-width", String(s.width ?? 2.5));
      node.setAttribute("stroke-linecap", s.cap ?? "round");
      node.setAttribute("stroke-linejoin", "round");
    }
    if (s.dash) node.setAttribute("stroke-dasharray", s.dash);
    if (s.opacity !== undefined) node.setAttribute("opacity", String(s.opacity));
    if (s.clip) node.setAttribute("clip-path", `url(#${s.clip})`);
    if (s.draw && !s.dash) node.setAttribute("pathLength", "1"); // a dashed line fades in: its dashes are its own
    this.svg.appendChild(this.place(node, { ...s, draw: s.draw && !s.dash }));
    return node;
  }

  path(d: string, s: ShapeStyle = {}): SVGPathElement {
    return this.shape(this.make("path", { d }), s);
  }
  line(x1: number, y1: number, x2: number, y2: number, s: ShapeStyle = {}): SVGPathElement {
    return this.path(`M${r(x1)} ${r(y1)}L${r(x2)} ${r(y2)}`, s);
  }
  rect(b: Box, s: ShapeStyle & { radius?: number } = {}): SVGRectElement {
    return this.shape(this.make("rect", { x: r(b.x), y: r(b.y), width: r(Math.max(0, b.w)), height: r(Math.max(0, b.h)), rx: s.radius ?? 0 }), s);
  }
  circle(x: number, y: number, radius: number, s: ShapeStyle = {}): SVGCircleElement {
    return this.shape(this.make("circle", { cx: r(x), cy: r(y), r: radius }), s);
  }
  /** A clip rectangle; returns its id. */
  clip(b: Box): string {
    const id = `s-clip-${++ids}`;
    const clip = this.make("clipPath", { id });
    clip.appendChild(this.make("rect", { x: b.x, y: b.y, width: b.w, height: b.h }));
    this.svg.appendChild(clip);
    return id;
  }

  /** An open arrowhead at (x, y), pointing along `angle`. */
  head(x: number, y: number, angle: number, stroke: string, size = 13): void {
    const wing = (turn: number) => `${r(x - size * Math.cos(angle + turn))} ${r(y - size * Math.sin(angle + turn))}`;
    this.path(`M${wing(0.48)}L${r(x)} ${r(y)}L${wing(-0.48)}`, { stroke, width: 3 });
  }

  /** Words at a point. Returns the box they take up. */
  label(text: Rich | Node, x: number, y: number, s: LabelStyle = {}): Box & { el: HTMLElement } {
    const el = document.createElement("div");
    el.className = `s-label${s.serif ? " serif" : ""}${s.italic ? " italic" : ""}${s.mono ? " mono" : ""}${s.halo ? " halo" : ""}`;
    el.appendChild(typeof text === "object" ? text : rich(text, this.values));
    el.style.fontSize = `${s.size ?? 23}px`;
    if (s.weight) el.style.fontWeight = String(s.weight);
    if (s.line) el.style.lineHeight = String(s.line);
    el.style.color = s.tone === "muted" ? "var(--s-muted)" : tone(s.tone);
    el.style.maxWidth = `${s.max ?? 320}px`;
    if (s.min) el.style.minWidth = `${s.min}px`;
    el.style.textAlign = s.align ?? (s.h === "middle" ? "center" : s.h === "right" ? "right" : "left");
    this.el.appendChild(this.place(el, s));
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = x - (s.h === "middle" ? w / 2 : s.h === "right" ? w : 0);
    const top = y - (s.v === "top" ? 0 : s.v === "bottom" ? h : h / 2);
    el.style.left = `${r(left)}px`;
    el.style.top = `${r(top)}px`;
    const box = { x: left, y: top, w, h, el };
    if (s.hold !== false) this.taken.push(box);
    return box;
  }

  /** The size a label would have, without leaving it there. */
  measure(text: Rich, s: LabelStyle = {}): { w: number; h: number } {
    const { w, h, el } = this.label(text, 0, 0, { ...s, hold: false });
    el.remove();
    return { w, h };
  }

  /** Put a label near a point where it covers the least: tried in order of preference. */
  near(text: Rich, at: Point | Point[], s: LabelStyle & { gap?: number; bounds?: Box; prefer?: Side[] } = {}): Box {
    const { w, h } = this.measure(text, s);
    const gap = s.gap ?? 16;
    const bounds = s.bounds ?? { x: 0, y: 0, w: this.w, h: this.h };
    const spots = Array.isArray(at) ? at : [at];
    let best: Point = spots[0], least = Infinity;
    const sides = s.prefer ?? SIDES;
    spots.forEach((p, k) => sides.forEach((side, i) => {
      for (const reach of [1, 1.9]) {
        const g = gap * reach;
        const x = side.includes("e") ? p.x + g : side.includes("w") ? p.x - g - w : p.x - w / 2;
        const y = side.includes("n") ? p.y - g * (side.length > 1 ? 0.55 : 1) - h : side.includes("s") ? p.y + g * (side.length > 1 ? 0.55 : 1) : p.y - h / 2;
        const box = { x, y, w, h };
        const out = Math.max(0, bounds.x - x) + Math.max(0, bounds.y - y) + Math.max(0, x + w - bounds.x - bounds.w) + Math.max(0, y + h - bounds.y - bounds.h);
        const cost = this.taken.reduce((sum, t) => sum + overlap(box, t, 5), 0) + out * 400 + i * 14 + k * 30 + (reach - 1) * 60;
        if (cost < least) [least, best] = [cost, { x, y }];
      }
    }));
    return this.label(text, best.x, best.y, { ...s, h: "left", v: "top", align: s.align ?? "left" });
  }

  /** Keep labels off a line. */
  avoid(points: Point[], thickness = 8): void {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 14));
      for (let k = 0; k < n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
        this.taken.push({ x: x - thickness / 2, y: y - thickness / 2, w: thickness, h: thickness });
      }
    }
  }

  /** A block of HTML in the figure (tables, code), placed like a label. */
  block(node: HTMLElement, b: { x: number; y: number; w: number }, part?: string): number {
    node.classList.add("s-block");
    Object.assign(node.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px` });
    this.el.appendChild(part ? this.place(node, { part }) : node);
    return node.offsetHeight;
  }

  /** Give an element of a block its turn in the entrance. */
  turn(node: HTMLElement, part?: string): void {
    this.place(node, { part });
  }
}

export type Side = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const SIDES: Side[] = ["ne", "nw", "se", "sw", "n", "e", "s", "w"];

export function overlap(a: Box, b: Box, pad = 0): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + pad;
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + pad;
  return w > 0 && h > 0 ? w * h : 0;
}

/** Push items apart along one axis so that none overlap, moving each as little as possible. */
export function spread(items: { at: number; size: number }[], from: number, to: number, gap = 6): number[] {
  const order = items.map((_, i) => i).sort((a, b) => items[a].at - items[b].at);
  const at = items.map((i) => i.at);
  for (let pass = 0; pass < 60; pass++) {
    let moved = 0;
    for (let k = 1; k < order.length; k++) {
      const a = order[k - 1], b = order[k];
      const short = (items[a].size + items[b].size) / 2 + gap - (at[b] - at[a]);
      if (short > 0.1) {
        at[a] -= short / 2;
        at[b] += short / 2;
        moved += short;
      }
    }
    for (const i of order) at[i] = Math.max(from + items[i].size / 2, Math.min(to - items[i].size / 2, at[i]));
    if (moved < 0.2) break;
  }
  return at;
}

export const r = (n: number) => Math.round(n * 100) / 100;

/** A smooth line through points (monotone, so it never overshoots the data). */
export function smooth(points: Point[]): string {
  if (points.length < 3) return points.map((p, i) => `${i ? "L" : "M"}${r(p.x)} ${r(p.y)}`).join("");
  const n = points.length, dx: number[] = [], m: number[] = [], t: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1].x - points[i].x || 1e-6);
    m.push((points[i + 1].y - points[i].y) / dx[i]);
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (2 * m[i - 1] * m[i]) / (m[i - 1] + m[i]);
  let d = `M${r(points[0].x)} ${r(points[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i], b = points[i + 1], third = dx[i] / 3;
    d += `C${r(a.x + third)} ${r(a.y + t[i] * third)} ${r(b.x - third)} ${r(b.y - t[i + 1] * third)} ${r(b.x)} ${r(b.y)}`;
  }
  return d;
}
