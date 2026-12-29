import { describe, expect, it } from "vitest";
import type { Chapter } from "../api";
import { knownOf } from "./known";

const chapter = (scores: [number, number][], more: Partial<Chapter> = {}) =>
  ({ chapter_id: "c", title: "C", mastery_status: "in_progress", mastery_score: 0, concepts: scores.map(([score, attempts], i) => ({ concept_id: `${i}`, name: `${i}`, score, attempts })), ...more }) as unknown as Chapter;

describe("how much is known", () => {
  it("counts an idea nobody asked about as not known", () => {
    expect(knownOf([chapter([[100, 1], [0, 0], [0, 0], [0, 0]], { mastery_score: 100 })])).toBe(25);
  });
  it("climbs over all chapters", () => {
    expect(knownOf([chapter([[100, 1]]), chapter([[0, 0]])])).toBe(50);
  });
  it("takes a passed test at its word", () => {
    expect(knownOf([chapter([[90, 1], [0, 0]], { mastery_status: "mastered", mastery_score: 88 })])).toBe(88);
  });
  it("is nothing without an outline", () => {
    expect(knownOf([])).toBe(0);
    expect(knownOf([chapter([])])).toBe(0);
  });
});
