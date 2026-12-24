import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceHash } from "../../vite.slides.config";
import { spread } from "./board";
import { backEdges, layers } from "./figures/graphs";
import { niceTicks } from "./figures/plot";

it("the engine the server uses is built from this source (npm run build:slides)", () => {
  const built = readFileSync(new URL("../../../backend/authoring/engine/SOURCE", import.meta.url), "utf8").trim();
  expect(built).toBe(sourceHash());
});

describe("placing things", () => {
  it("pushes labels apart, keeps their order, and stays inside", () => {
    const at = spread([{ at: 50, size: 20 }, { at: 52, size: 20 }, { at: 95, size: 20 }], 0, 100, 4);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(23.5);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(23.5);
    expect(Math.max(...at)).toBeLessThanOrEqual(90);
  });
  it("chooses round ticks", () => {
    expect(niceTicks(0, 12, 6)).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect(niceTicks(0.13, 0.52, 4)).toEqual([0.2, 0.30000000000000004, 0.4, 0.5]);
  });
  it("orders a flow by what leads to what, with loops pointing back", () => {
    const edges = [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "c" }, { from: "c", to: "a" }];
    const back = backEdges(["a", "b", "c"], edges);
    expect([...back]).toEqual([3]);
    expect(Object.fromEntries(layers(["a", "b", "c"], edges, back))).toEqual({ a: 0, b: 1, c: 2 });
  });
});
