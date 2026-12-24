// What a slide is made of. The tutor's model writes one of these as JSON (backend/authoring/spec.py checks it);
// the engine in this folder decides where everything goes and draws it. No coordinates anywhere: the model
// supplies the idea and the data, never the layout.

/** A number, or a formula that uses the slide's values: 7, "r", "price(r) * 2". */
export type Num = number | string;

/** Text may contain **bold**, ==the one highlighted phrase==, $maths$, `code` and live numbers: <<price(r)|$2>>. */
export type Rich = string;

export type Tone = "ink" | "grey" | "blue" | "green" | "amber" | "red" | "violet";

/** A named quantity of the slide. With `min` and `max` the student can move it. */
export interface Value {
  id: string;
  label?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** How to print it: see formula.ts, e.g. "$2", "1%", "0". */
  format?: string;
}

export interface Axis {
  label?: Rich;
  min?: Num;
  max?: Num;
  format?: string;
  log?: boolean;
}

export interface PlotFigure {
  type: "plot";
  x: Axis;
  y: Axis;
  curves?: { name?: Rich; f: string; tone?: Tone; dashed?: boolean; from?: Num; to?: Num }[];
  data?: { name?: Rich; points: [Num, Num][]; tone?: Tone; line?: boolean }[];
  points?: { x: Num; y?: Num; label?: Rich; tone?: Tone; drop?: boolean }[];
  bands?: { from: Num; to: Num; axis?: "x" | "y"; label?: Rich; tone?: Tone }[];
  rules?: { x?: Num; y?: Num; label?: Rich; tone?: Tone }[];
  /** Shade between a curve and the axis (or a second curve). */
  area?: { under: string; over?: string; from?: Num; to?: Num; label?: Rich; tone?: Tone };
}
export interface BarsFigure {
  type: "bars";
  bars: { label: Rich; value?: Num; tone?: Tone; note?: Rich; parts?: { label?: Rich; value: Num; tone?: Tone }[] }[];
  format?: string;
  max?: Num;
  rule?: { value: Num; label?: Rich };
}
export interface FlowFigure {
  type: "flow";
  nodes: { id: string; label: Rich; sub?: Rich; tone?: Tone; shape?: "box" | "round" | "choice" | "store" }[];
  edges: { from: string; to: string; label?: Rich; dashed?: boolean; tone?: Tone }[];
  direction?: "across" | "down";
}
export interface SequenceFigure {
  type: "sequence";
  actors: Rich[];
  messages: { from: number; to: number; label: Rich; dashed?: boolean; tone?: Tone }[];
}
export interface TimelineFigure {
  type: "timeline";
  events: { at: Rich; title: Rich; text?: Rich; tone?: Tone }[];
}
export interface GridFigure {
  type: "grid";
  rows?: Rich[];
  cols?: Rich[];
  cells: Num[][];
  row_title?: Rich;
  col_title?: Rich;
  heat?: boolean;
  format?: string;
  focus?: [number, number][];
}
export interface TableFigure {
  type: "table";
  cols: Rich[];
  rows: Rich[][];
  focus_col?: number;
  focus_row?: number;
}
export interface EquationFigure {
  type: "equation";
  parts: { tex: string; note?: Rich; tone?: Tone }[];
}
export interface StepsFigure {
  type: "steps";
  steps: { say: Rich; tex?: string; out?: Rich }[];
}
export interface TreeFigure {
  type: "tree";
  nodes: { id: string; label: Rich; parent?: string; edge?: Rich; tone?: Tone }[];
}
export interface DotsFigure {
  type: "dots";
  groups: { label: Rich; count: Num; tone?: Tone }[];
}
export interface CellsFigure {
  type: "cells";
  cells: { label: Rich; sub?: Rich; tone?: Tone }[];
  arcs?: { from: number; to: number; label?: Rich; tone?: Tone; weight?: Num }[];
  spans?: { from: number; to: number; label: Rich; tone?: Tone }[];
}
export interface VersusFigure {
  type: "versus";
  left: { title: Rich; lines: Rich[]; tone?: Tone };
  right: { title: Rich; lines: Rich[]; tone?: Tone };
  /** The left side is the tempting wrong belief: it gets crossed out. */
  myth?: boolean;
}
export interface CodeFigure {
  type: "code";
  code: string;
  notes?: { line: number; to?: number; text: Rich; tone?: Tone }[];
}
export interface NumberFigure {
  type: "number";
  value: Rich;
  caption?: Rich;
  before?: Rich;
}
export interface PointsFigure {
  type: "points";
  items: { title: Rich; text?: Rich }[];
  numbered?: boolean;
}
export interface RouteFigure {
  type: "route";
  stops: { title: Rich; text?: Rich }[];
  /** The stop we are about to start, counted from 0. */
  here?: number;
}
export interface DrawingFigure {
  type: "drawing";
  svg: string;
}

export type Figure =
  | PlotFigure | BarsFigure | FlowFigure | SequenceFigure | TimelineFigure | GridFigure | TableFigure
  | EquationFigure | StepsFigure | TreeFigure | DotsFigure | CellsFigure | VersusFigure | CodeFigure
  | NumberFigure | PointsFigure | RouteFigure | DrawingFigure;

export interface SlideSpec {
  kind?: "title" | "section" | "content";
  /** Big chapter number on a section slide. */
  number?: number;
  headline: Rich;
  lede?: Rich;
  figure?: Figure | null;
  /** Short remarks set beside or under the figure. */
  notes?: Rich[];
  /** The question the slide leaves open. */
  ask?: Rich;
  values?: Value[];
  /** "price(r) = 5/(1+r/100) + 105/(1+r/100)^2" */
  formulas?: string[];
}

/** A named region the tutor can point at, in 0..1000 slide coordinates. */
export interface Anchor {
  label: string;
  box: [number, number, number, number];
}

export const SLIDE_W = 1600;
export const SLIDE_H = 900;
/** The still picture keeps a footer under this. */
export const CONTENT_H = 856;
