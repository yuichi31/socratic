import { describe, expect, it } from "vitest";
import { matchCommands } from "./CommandPalette";
import { conceptLevel, gapName, gapText } from "./OutlinePanel";
import { summaryLine } from "./WrapUp";

describe("what the student reads about their progress", () => {
  it("states a wrong belief as the belief, not as a report about them", () => {
    expect(gapText("The student believes that the price stays at par.")).toBe("The price stays at par.");
    expect(gapText("Assumed the cache is quadratic.")).toBe("Assumed the cache is quadratic.");
  });
  it("names a gap only when the name adds something", () => {
    expect(gapName({ concept: "The price stays at par because", description: "The price stays at par because payments do." })).toBeNull();
    expect(gapName({ concept: "present value", description: "Discounting is optional." })).toBe("Present value");
  });
  it("grades ideas by evidence", () => {
    expect([[0, 0], [30, 1], [60, 2], [90, 2]].map(([score, attempts]) => conceptLevel({ score, attempts }))).toEqual(["untested", "shaky", "growing", "solid"]);
  });
  it("sums up a sitting", () => {
    const base = { minutes: 12, slides: 4, questions: [], checks: [], gaps: [], dueCards: 0, known: [0, 0] as [number, number] };
    expect(summaryLine(base)).toBe("12 minutes and 4 slides.");
    expect(summaryLine({ ...base, slides: 1, questions: [{ question: "Why?", outcome: "correct" }] })).toBe("12 minutes, 1 slide and 1 question answered.");
  });
  it("finds commands by any of their words", () => {
    const list = [{ id: "a", label: "Sketchpad", also: "whiteboard draw", run: () => undefined }, { id: "b", label: "Notes", run: () => undefined }];
    expect(matchCommands(list, "white dr").map((c) => c.id)).toEqual(["a"]);
    expect(matchCommands(list, "")).toHaveLength(2);
    const mixed = [{ id: "explain", label: "Explain", run: () => undefined }, { id: "layout", label: "Layout", run: () => undefined }];
    expect(matchCommands(mixed, "la").map((c) => c.id)).toEqual(["layout", "explain"]);
  });
});
