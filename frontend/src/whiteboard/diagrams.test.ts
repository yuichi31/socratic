import { describe, expect, it } from "vitest";
import { placeBeside, svgDataUrl, svgSize } from "./diagrams";

describe("placeBeside", () => {
  const box = (x: number, y: number, width = 10, height = 10) => ({ x, y, width, height });

  it("keeps a diagram at the origin on an empty board", () => {
    expect(placeBeside([], [box(50, 70), box(80, 90)])).toEqual([box(0, 0), box(30, 20)]);
  });

  it("puts the diagram to the right of the drawing, top-aligned, keeping its layout", () => {
    const placed = placeBeside([box(0, 20, 100, 50)], [box(5, 5), box(25, 15)], 80);
    expect(placed).toEqual([box(180, 20), box(200, 30)]);
  });
});

describe("svg helpers", () => {
  it("reads the size from attributes, else the viewBox, and clamps extremes", () => {
    expect(svgSize('<svg width="640" height="320" viewBox="0 0 800 500">')).toEqual({ width: 640, height: 320 });
    expect(svgSize('<svg viewBox="0 0 800 500">')).toEqual({ width: 800, height: 500 });
    expect(svgSize("<svg width='100%' height='100%' viewBox='0, 0, 900, 600'>")).toEqual({ width: 900, height: 600 });
    expect(svgSize('<svg width="20" height="9000">')).toEqual({ width: 64, height: 4096 });
  });

  it("encodes non-ASCII text in data URLs", () => {
    const url = svgDataUrl("<svg><text>µs → ns</text></svg>");
    expect(url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0)));
    expect(decoded).toContain("µs → ns");
  });
});
