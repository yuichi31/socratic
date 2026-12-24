// Puts a slide together: headline, figure, remarks, question. Two hosts use it: the headless browser that makes the
// PNG and PDF (still.ts), and the lesson screen, where the slide is live (LiveSlide.tsx).

import { Board, type Point, smooth, tone } from "./board";
import { Formulas, show } from "./formula";
import { draw, wantsWidth } from "./figures";
import type { PlotHandle, PlotMemo } from "./figures/plot";
import { plain, rich, type Values } from "./rich";
import { type Anchor, CONTENT_H, type Figure, type Rich, SLIDE_H, SLIDE_W, type SlideSpec, type Value } from "./types";

const EDGE = 76;
const TOP = 58;
const WIDE = SLIDE_W - EDGE * 2;
const SIDE = 400; // the column for remarks
const ENTER_MS = 2600; // the whole entrance, however many parts there are
const BEAT_MS = 130;

/** What a student drew before seeing the curve, next to what is true. */
export interface GuessResult {
  /** 0 to 1: how much of the picture they had. */
  close: number;
  /** For the tutor: the guess and the truth at a few places. */
  summary: string;
}

export interface SlideHandle {
  /** Values the student can move, with where they stand now. */
  knobs: Value[];
  set: (values: Record<string, number>, smoothly?: boolean) => void;
  /** Called with every change; `settled` when the student lets go after dragging on the figure itself. */
  onMove: ((values: Record<string, number>, settled: boolean) => void) | null;
  canGuess: boolean;
  guess: (done: (result: GuessResult) => void) => void;
  stopGuess: () => void;
  replay: () => void;
  anchors: () => Anchor[];
  /** What is wrong with the slide itself, for its author. */
  issues: string[];
  destroy: () => void;
}

interface Painted { board: Board; el: HTMLElement; used: number }

export interface MountOptions {
  live?: boolean;
  /** Play the entrance. */
  enter?: boolean;
}

const div = (className: string, ...children: (Node | string)[]) => {
  const node = document.createElement("div");
  node.className = className;
  node.append(...children);
  return node;
};

export function mountSlide(host: HTMLElement, spec: SlideSpec, options: MountOptions = {}): SlideHandle {
  const issues: string[] = [];
  const complain = (text: string) => issues.includes(text) || issues.push(text);
  const values = spec.values ?? [];
  const knobs = values.filter((v) => v.min !== undefined && v.max !== undefined && v.max > v.min).slice(0, 3);
  const scope: Record<string, number> = Object.fromEntries(values.map((v) => [v.id, v.value]));
  const formats = Object.fromEntries(values.filter((v) => v.format).map((v) => [v.id, v.format!]));
  let formulas: Formulas;
  try {
    formulas = new Formulas(spec.formulas);
  } catch (error) {
    complain((error as Error).message);
    formulas = new Formulas();
  }
  const memo: PlotMemo = {};
  let plotted: PlotHandle | null = null, board: Board | null = null;
  let drawn: Point[] | null = null; // the student's own curve, in data units
  let guessing: ((result: GuessResult) => void) | null = null;
  let tween = 0;
  let memoZoom = 0;

  host.classList.add("s-host");

  const compose = (enter: boolean) => {
    const v: Values = { formulas, scope, formats };
    const page = div(`s-page s-${spec.kind ?? "content"}${enter ? " s-enter" : ""}`);
    host.replaceChildren(page);
    const text = (className: string, source: Rich, tag = "div") => {
      const node = document.createElement(tag);
      node.className = className;
      if (className.startsWith("s-headline") || className.startsWith("s-ask")) node.dataset.anchor = className.startsWith("s-ask") ? "question" : "headline";
      try {
        node.appendChild(rich(source, v));
      } catch (error) {
        complain((error as Error).message);
        node.textContent = source.replace(/<<.*?>>/g, "?");
      }
      return node;
    };
    if (spec.kind === "section") return section(page, text);
    if (spec.kind === "title") return title(page, text, v);

    const spoken = (label: Rich | undefined, other: string) => {
      const name = plain(label ?? other, v);
      return `**${name.split(" ").map((w) => (/^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w)).join(" ")}**`;
    };
    const head = div("s-head");
    const plotFigure = spec.figure?.type === "plot" ? spec.figure : null;
    if (guessing && plotFigure) head.append(text("s-headline", `Draw what happens to ${spoken(plotFigure.y.label, "y")} as ${spoken(plotFigure.x.label, "x")} grows`, "h1"));
    else {
      head.append(text("s-headline", spec.headline, "h1"));
      if (spec.lede) head.append(text("s-lede", spec.lede, "p"));
    }
    page.append(head);
    const y0 = TOP + head.offsetHeight + 40, room = CONTENT_H - y0 - 36;
    const notes = guessing ? [] : (spec.notes ?? []).slice(0, 3), ask = guessing ? undefined : spec.ask;
    let figure = spec.figure ?? null;
    if (!figure && notes.length) figure = { type: "points", items: notes.map((title) => ({ title })) };
    const remarks = spec.figure ? notes : [];
    const words = remarks.length + (ask ? 1 : 0);

    if (!figure) {
      if (ask) page.append(place(text("s-ask big", ask), EDGE, y0 + room * 0.2, 1100));
      return;
    }
    const beside = (spec.notes?.length || spec.ask) && !wantsWidth(figure); // also while guessing: the axes stay where they are
    if (beside) {
      const w = WIDE - SIDE - 64;
      const b = paint(page, figure, w, room, v);
      const lift = Math.min(70, Math.max(0, (room - b.used) * 0.4));
      place(b.el, EDGE, y0 + lift);
      const side = place(div("s-side"), EDGE + w + 64, y0 + lift, SIDE);
      page.append(side);
      for (const note of remarks) side.append(text("s-note", note));
      if (ask) side.append(text("s-ask", ask));
      const tall = Math.max(b.used, Math.min(room, 420));
      side.style.minHeight = `${tall}px`;
      if (side.offsetHeight > room + 6) complain(`the notes beside the figure are ${Math.round(side.offsetHeight - room)}px too tall: shorten them or drop one`);
      return;
    }
    let foot: HTMLElement | null = null;
    if (words) {
      foot = place(div("s-foot"), EDGE, 0, WIDE);
      foot.style.gridTemplateColumns = ask ? `repeat(${words}, minmax(0, 1fr))` : `repeat(${Math.max(2, words)}, minmax(0, 1fr))`;
      for (const note of remarks) foot.append(text("s-note", note));
      if (ask) foot.append(text("s-ask", ask));
      page.append(foot);
    }
    const under = foot ? foot.offsetHeight + 52 : 0;
    const b = paint(page, figure, WIDE, room - under, v);
    const lift = Math.min(84, Math.max(0, (room - under - b.used) * 0.38));
    place(b.el, EDGE, y0 + lift);
    if (foot) foot.style.top = `${Math.min(CONTENT_H - 36 - foot.offsetHeight, y0 + lift + b.used + 52 + Math.min(40, lift * 0.5))}px`;
  };

  const place = <T extends HTMLElement>(node: T, x: number, y: number, w?: number): T => {
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    if (w) node.style.width = `${w}px`;
    return node;
  };

  /** Draw a figure in w by h. One that leaves much of its height empty is drawn again on a smaller board and
   *  enlarged, so a short flow is not lost in a big space. */
  const paint = (page: HTMLElement, figure: Figure, w: number, h: number, v: Values): Painted => {
    let out = attempt(page, figure, w, h, v, 1);
    if (figure.type === "plot") return out;
    const kept = issues.length;
    for (const zoom of [memoZoom, ...(memoZoom ? [] : [1.45, 1.3, 1.18])]) {
      if (!zoom || out.used * zoom > h * 0.94) continue;
      const bigger = attempt(page, figure, w / zoom, h / zoom, v, zoom);
      if (issues.length === kept && !bigger.board.cramped && bigger.used <= h * 0.94) {
        out.board.el.remove();
        out = bigger;
        memoZoom = zoom;
        break;
      }
      issues.length = kept;
      bigger.board.el.remove();
    }
    board = out.board;
    return out;
  };

  const attempt = (page: HTMLElement, figure: Figure, w: number, h: number, v: Values, zoom: number): Painted => {
    const b = new Board(w, Math.max(120, h), v);
    b.bare = spec.kind === "title";
    b.el.style.transform = zoom === 1 ? "" : `scale(${zoom})`;
    page.append(b.el);
    try {
      const f = guessing && figure.type === "plot" ? { ...figure, curves: [], data: [], points: [], bands: [], rules: [], area: undefined } : figure;
      const handle = draw(b, f, knobs, memo);
      if (!guessing) plotted = handle;
      else if (handle && plotted) plotted = { ...handle, curve: plotted.curve };
      if (figure.type === "plot" && plotted && drawn) overlay(b, plotted);
      if (b.used > h + 8) complain(`the figure needs ${Math.round(b.used)}px of height and has ${Math.round(h)}px: use fewer rows, or shorter text`);
      const wide = [...b.el.querySelectorAll<HTMLElement>(".s-block")].find((n) => n.scrollWidth > n.clientWidth + 4);
      if (wide) complain("the figure is too wide: shorten its text or use fewer columns");
    } catch (error) {
      complain(`the figure can't be drawn: ${(error as Error).message}`);
      b.used = Math.min(h, 200);
    }
    if (b.used < h) b.size(w, Math.max(60, Math.ceil(b.used)));
    b.el.style.setProperty("--beat", `${Math.min(BEAT_MS, ENTER_MS / Math.max(1, last(b)))}ms`);
    board = b;
    return { board: b, el: b.el, used: b.used * zoom };
  };
  const last = (b: Board) => Math.max(0, ...[...b.el.querySelectorAll<HTMLElement | SVGElement>("[style*='--at']")].map((n) => Number(n.style.getPropertyValue("--at"))));

  const title = (page: HTMLElement, text: (c: string, s: Rich, tag?: string) => HTMLElement, v: Values) => {
    const w = spec.figure ? 760 : 1240;
    const words = div("s-title-words", text("s-headline", spec.headline, "h1"));
    if (spec.lede) words.append(text("s-lede", spec.lede, "p"));
    if (spec.ask) words.append(text("s-ask", spec.ask));
    page.append(place(words, EDGE + 12, 0, w));
    words.style.top = `${Math.max(TOP, (CONTENT_H - words.offsetHeight) * 0.42)}px`;
    if (!spec.figure) return;
    const fw = WIDE - w - 70, fh = 560;
    const b = paint(page, spec.figure, fw, fh, v);
    place(b.el, EDGE + w + 70, (CONTENT_H - b.used) * 0.46);
  };

  const section = (page: HTMLElement, text: (c: string, s: Rich, tag?: string) => HTMLElement) => {
    const x = spec.number ? 470 : EDGE + 12;
    if (spec.number) page.append(place(div("s-numeral", String(spec.number)), EDGE - 6, 150));
    const words = div("s-title-words", text("s-headline", spec.headline, "h1"));
    if (spec.lede) words.append(text("s-lede", spec.lede, "p"));
    if (spec.ask) words.append(text("s-ask", spec.ask));
    page.append(place(words, x, 0, SLIDE_W - x - 150));
    words.style.top = `${Math.max(TOP, (CONTENT_H - words.offsetHeight) * 0.42)}px`;
  };

  // --- drawing a guess ---

  /** The student's curve in pen, and once it is done, the gap to the real one. */
  const overlay = (b: Board, p: PlotHandle) => {
    if (!drawn || drawn.length < 2) return;
    const mine = drawn.map((q) => p.toScreen(q.x, q.y));
    if (!guessing) {
      const truth = drawn.map((q) => ({ x: q.x, y: at(p.curve, q.x) })).map((q) => p.toScreen(q.x, q.y));
      const gap = b.path(`M${[...mine, ...truth.reverse()].map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join("L")}Z`, { fill: "var(--s-violet-wash)", opacity: 0.75 });
      b.svg.insertBefore(gap, b.svg.firstChild);
    }
    b.path(smooth(mine), { stroke: tone("violet"), width: 4, still: true }).classList.add("s-guess");
    b.avoid(mine);
    if (!guessing) b.near("Your guess", [0.7, 0.3, 0.85, 0.15].map((u) => mine[Math.floor((mine.length - 1) * u)]), { size: 25, weight: 600, tone: "violet", still: true });
  };
  const at = (curve: Point[], x: number) => {
    const i = curve.findIndex((q) => q.x >= x);
    if (i <= 0) return curve[i < 0 ? curve.length - 1 : 0].y;
    const a = curve[i - 1], z = curve[i];
    return a.y + ((z.y - a.y) * (x - a.x)) / (z.x - a.x || 1);
  };

  const finishGuess = () => {
    const done = guessing, p = plotted;
    if (!done || !p || !drawn) return;
    guessing = null;
    compose(true);
    const [lo, hi] = p.yRange, truth = drawn.map((q) => at(p.curve, q.x));
    const off = drawn.reduce((s, q, i) => s + Math.abs(q.y - truth[i]), 0) / drawn.length / (hi - lo);
    const f = spec.figure?.type === "plot" ? spec.figure : null;
    const say = [0, 0.25, 0.5, 0.75, 1].map((u) => {
      const i = Math.round(u * (drawn!.length - 1)), q = drawn![i];
      return `at ${show(q.x, f?.x.format)} drew ${show(q.y, f?.y.format)}, really ${show(truth[i], f?.y.format)}`;
    });
    done({ close: Math.max(0, 1 - off * 2.5), summary: say.join("; ") });
  };

  const pointer = (event: PointerEvent): Point => {
    const box = board!.el.getBoundingClientRect(), k = box.width / board!.w;
    return { x: (event.clientX - box.left) / k, y: (event.clientY - box.top) / k };
  };
  let held: string | null = null, last_: Point | null = null;
  const down = (event: PointerEvent) => {
    if (!board || !plotted) return;
    const p = pointer(event);
    if (guessing) {
      last_ = null; // a stroke may start anywhere: it is held to the axes
      drawn ??= [];
      held = "guess";
    } else {
      const near = plotted.drags.map((d) => ({ id: d.id, far: Math.hypot(d.at.x - p.x, d.at.y - p.y) })).sort((a, b) => a.far - b.far)[0];
      if (!near || near.far > 46) return;
      held = near.id;
      host.classList.add("s-holding");
    }
    event.preventDefault();
    host.setPointerCapture(event.pointerId);
    move(event);
  };
  const move = (event: PointerEvent) => {
    if (!held || !plotted) return;
    const p = pointer(event), to = plotted.toData(p.x, p.y);
    if (held === "guess") {
      if (last_ && (p.x > plotted.box.x + plotted.box.w + 3 || p.x < plotted.box.x - 3)) return; // past the end of the axis
      // One height per place: drawing back over a stretch replaces it.
      const from = last_ ?? to, lo = Math.min(from.x, to.x), hi = Math.max(from.x, to.x);
      drawn = [...drawn!.filter((q) => q.x < lo || q.x > hi), ...(from.x === to.x ? [] : [from]), to].sort((a, b) => a.x - b.x)
        .filter((q, i, all) => i === 0 || q.x > all[i - 1].x);
      last_ = to;
      board!.svg.querySelector(".s-guess")?.remove();
      if (drawn.length > 1) board!.path(`M${drawn.map((q) => plotted!.toScreen(q.x, q.y)).map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join("L")}`, { stroke: tone("violet"), width: 4.5, still: true }).classList.add("s-guess");
      return;
    }
    move_(held, to.x);
  };
  const move_ = (id: string, value: number) => {
    const k = knobs.find((x) => x.id === id)!;
    const step = k.step ?? (k.max! - k.min!) / 100;
    const next = Math.max(k.min!, Math.min(k.max!, Math.round(value / step) * step));
    if (Math.abs(next - scope[id]) < 1e-12) return;
    scope[id] = Number(next.toPrecision(12));
    compose(false);
    handle.onMove?.({ ...scope }, false);
  };
  const up = () => {
    if (!held) return;
    const was = held;
    held = null;
    host.classList.remove("s-holding");
    if (was !== "guess") return handle.onMove?.({ ...scope }, true);
    const [x0, x1] = memo.x!;
    if (drawn && drawn.length > 3 && drawn[drawn.length - 1].x - drawn[0].x > (x1 - x0) * 0.72) finishGuess();
  };
  if (options.live) {
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointercancel", up);
  }

  const handle: SlideHandle = {
    knobs, issues, onMove: null,
    canGuess: spec.figure?.type === "plot" && ((spec.figure.curves?.length ?? 0) === 1 || (!spec.figure.curves?.length && spec.figure.data?.filter((d) => d.line).length === 1)),
    set(to, smoothly = false) {
      cancelAnimationFrame(tween);
      const from = { ...scope }, goal = Object.entries(to).filter(([id]) => id in scope).map(([id, v]) => {
        const k = knobs.find((x) => x.id === id);
        return [id, k ? Math.max(k.min!, Math.min(k.max!, v)) : v] as const;
      });
      const put = (u: number) => {
        for (const [id, v] of goal) scope[id] = u === 1 ? v : from[id] + (v - from[id]) * u;
        compose(false);
        handle.onMove?.({ ...scope }, false);
      };
      if (!smoothly) return put(1);
      const start = performance.now(), ms = 1300;
      const frame = (now: number) => {
        const t = Math.max(0, Math.min(1, (now - start) / ms));
        put(t === 1 ? 1 : t * t * (3 - 2 * t));
        if (t < 1) tween = requestAnimationFrame(frame);
      };
      tween = requestAnimationFrame(frame);
    },
    guess(done) {
      drawn = null;
      guessing = done;
      host.classList.add("s-guessing");
      compose(false);
    },
    stopGuess() {
      host.classList.remove("s-guessing");
      drawn = null;
      if (guessing) {
        guessing = null;
        compose(false);
      } else compose(false);
    },
    replay: () => compose(true),
    anchors() {
      const at0 = host.getBoundingClientRect(), k = at0.width / SLIDE_W || 1;
      const seen = new Set<string>();
      return [...host.querySelectorAll<HTMLElement>("[data-anchor]")].flatMap((node) => {
        const label = node.dataset.anchor ?? node.getAttribute("data-anchor") ?? "", q = node.getBoundingClientRect();
        if (!label.trim() || seen.has(label) || q.width < 2 || q.height < 2) return [];
        seen.add(label);
        const part = (n: number, of: number) => Math.max(0, Math.min(1000, Math.round((n / k / of) * 1000)));
        return [{ label: label.slice(0, 60), box: [part(q.left - at0.left, SLIDE_W), part(q.top - at0.top, SLIDE_H), part(q.right - at0.left, SLIDE_W), part(q.bottom - at0.top, SLIDE_H)] as Anchor["box"] }];
      });
    },
    destroy() {
      cancelAnimationFrame(tween);
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointercancel", up);
      host.replaceChildren();
      host.classList.remove("s-host", "s-guessing", "s-holding");
    },
  };
  compose(Boolean(options.enter));
  return handle;
}

/** Everything a slide is set in; measuring before these are there would misplace labels. */
export async function slideFonts(): Promise<void> {
  const faces = ['500 40px "Literata Variable"', 'italic 400 28px "Literata Variable"', '400 24px "Schibsted Grotesk Variable"', '600 24px "Schibsted Grotesk Variable"'];
  await Promise.all(faces.map((f) => document.fonts.load(f, "Ag 0"))).catch(() => undefined);
}
