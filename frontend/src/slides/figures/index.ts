import type { Board } from "../board";
import type { Figure, Value } from "../types";
import { bars, dots, number } from "./amounts";
import { drawing } from "./drawing";
import { flow, sequence, tree } from "./graphs";
import { plot, type PlotHandle, type PlotMemo } from "./plot";
import { cells, route, timeline } from "./rows";
import { code, equation, grid, points, steps, table, versus } from "./written";

/** Draw a figure on its board. A plot hands back what is needed to drag and to guess. */
export function draw(b: Board, f: Figure, knobs: Value[], memo: PlotMemo): PlotHandle | null {
  switch (f.type) {
    case "plot": return plot(b, f, knobs, memo);
    case "bars": bars(b, f); break;
    case "dots": dots(b, f); break;
    case "number": number(b, f); break;
    case "flow": flow(b, f); break;
    case "sequence": sequence(b, f); break;
    case "tree": tree(b, f); break;
    case "timeline": timeline(b, f); break;
    case "route": route(b, f); break;
    case "cells": cells(b, f); break;
    case "table": table(b, f); break;
    case "grid": grid(b, f); break;
    case "equation": equation(b, f); break;
    case "steps": steps(b, f); break;
    case "versus": versus(b, f); break;
    case "code": code(b, f); break;
    case "points": points(b, f); break;
    case "drawing": drawing(b, f); break;
  }
  return null;
}

/** Figures that need the whole width; their notes go underneath. */
export function wantsWidth(f: Figure): boolean {
  switch (f.type) {
    case "sequence": case "plot": case "bars": case "dots": case "drawing": case "grid": return false;
    case "table": return f.cols.length > 3;
    case "code": return Boolean(f.notes?.length);
    case "tree": return new Set(f.nodes.map((n) => n.parent)).size > 3;
    default: return true;
  }
}
