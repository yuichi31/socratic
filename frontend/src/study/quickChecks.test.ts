import { describe, expect, it } from "vitest";
import { dueSpan, kindFor } from "./quickChecks";

const chapters = [{ slide_range: [0, 4] as [number, number] }, { slide_range: [5, 9] as [number, number] }];
const set = (...n: number[]) => new Set(n);

describe("quiz cards in the conversation", () => {
  it("come after the chosen number of taught slides", () => {
    expect(dueSpan(set(0, 1), set(), 1, 3, chapters)).toBeNull();
    expect(dueSpan(set(0, 1, 2), set(), 2, 3, chapters)).toEqual({ since: 0, slide: 2 });
    expect(dueSpan(set(0), set(), 0, 1, chapters)).toEqual({ since: 0, slide: 0 });
  });
  it("count only slides that weren't asked about yet", () => {
    expect(dueSpan(set(0, 1, 2, 3), set(0, 1, 2), 3, 3, chapters)).toBeNull();
    expect(dueSpan(set(0, 1, 2), set(0, 1, 2), 2, 1, chapters)).toBeNull();
  });
  it("close a chapter early instead of crossing into the next", () => {
    expect(dueSpan(set(0, 1, 2, 3, 4), set(0, 1, 2), 4, 3, chapters)).toEqual({ since: 3, slide: 4 });
    expect(dueSpan(set(3, 5), set(), 5, 2, chapters)).toBeNull();
  });
  it("don't fire for a slide that was only flipped past", () => {
    expect(dueSpan(set(0, 1, 2), set(), 3, 3, chapters)).toBeNull();
  });
  it("alternate kinds when both are wanted", () => {
    expect([0, 1, 2].map((n) => kindFor("mixed", n))).toEqual(["mcq", "short_answer", "mcq"]);
    expect(kindFor("short_answer", 0)).toBe("short_answer");
  });
});
