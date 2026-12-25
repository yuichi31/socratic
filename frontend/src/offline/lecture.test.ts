import { describe, expect, it } from "vitest";
import { clampAt, readProgress, spoken, type OfflineLecture } from "./lecture";

const lecture = { slides: [{}, {}, {}] } as OfflineLecture;

describe("an offline lecture", () => {
  it("opens where it was left, whatever is in storage", () => {
    expect(readProgress(lecture, null)).toEqual({ at: -1, marks: {} });
    expect(readProgress(lecture, "not json")).toEqual({ at: -1, marks: {} });
    expect(readProgress(lecture, JSON.stringify({ at: 9, marks: { 1: "had", 2: "yes", 7: "missed" } }))).toEqual({ at: 3, marks: { 1: "had" } });
    expect(clampAt(-4, lecture)).toBe(-1);
  });
  it("reads aloud words, not markup", () => {
    expect(spoken("The **price** falls by `D` when $y$ rises: $P = \\frac{C}{y}$.")).toBe("The price falls by D when y rises: this formula.");
  });
});
