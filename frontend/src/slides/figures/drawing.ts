// The way out for what no figure covers (a geometry sketch, an organ, a circuit): the author's own SVG. It is
// rebuilt from a short list of allowed elements and attributes, so nothing in it can run or load anything.

import type { Board } from "../board";
import type { DrawingFigure } from "../types";

const TAGS = new Set(["svg", "g", "path", "line", "rect", "circle", "ellipse", "polygon", "polyline", "text", "tspan", "defs", "marker", "linearGradient", "radialGradient", "stop", "clipPath"]);
const ATTRS = new Set(["viewBox", "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "dx", "dy", "width", "height", "points", "transform", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "opacity", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "id", "marker-end", "marker-start", "marker-mid", "markerWidth", "markerHeight", "refX", "refY", "orient", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "clip-path", "data-anchor"]);
const SHAPES = "path,line,rect,circle,ellipse,polygon,polyline,text";

export function drawing(b: Board, f: DrawingFigure): void {
  const source = new DOMParser().parseFromString(f.svg, "image/svg+xml");
  const root = source.documentElement;
  if (root.nodeName !== "svg" || source.querySelector("parsererror")) throw new Error("the drawing is not valid SVG");
  const copy = (from: Element): Element | null => {
    if (!TAGS.has(from.nodeName)) return null;
    const to = document.createElementNS("http://www.w3.org/2000/svg", from.nodeName);
    for (const a of from.attributes) if (ATTRS.has(a.name) && !/url\(\s*['"]?(?!#)|javascript:/i.test(a.value)) to.setAttribute(a.name, a.value);
    for (const child of from.childNodes) {
      if (child.nodeType === 3) to.appendChild(document.createTextNode(child.textContent ?? ""));
      else if (child.nodeType === 1) {
        const node = copy(child as Element);
        if (node) to.appendChild(node);
      }
    }
    return to;
  };
  const svg = copy(root) as SVGSVGElement;
  const [, , vw, vh] = (svg.getAttribute("viewBox") ?? `0 0 ${root.getAttribute("width") ?? 1000} ${root.getAttribute("height") ?? 600}`).split(/[\s,]+/).map(Number);
  const scale = Math.min(b.w / vw, b.h / vh);
  svg.setAttribute("width", String(vw * scale));
  svg.setAttribute("height", String(vh * scale));
  svg.classList.add("s-drawing");
  svg.style.left = `${(b.w - vw * scale) / 2}px`;
  b.el.appendChild(svg);
  const shapes = svg.querySelectorAll<SVGElement>(SHAPES);
  shapes.forEach((shape, i) => {
    b.next(Math.min(1, 12 / shapes.length));
    shape.classList.add("b-in");
    shape.style.setProperty("--at", String(i * Math.min(1, 12 / shapes.length)));
  });
  b.used = vh * scale;
}
