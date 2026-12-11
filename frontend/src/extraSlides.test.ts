import { describe, expect, it } from "vitest";
import type { ExtraSlideInfo } from "./api";
import { extraLabel, extrasAfter, filmstripEntries, newestExtraAfter } from "./extraSlides";

const extra = (id: string, after: number): ExtraSlideInfo => ({
  extra_id: id, after_index: after, request: "", title: `title ${id}`, role: "concept", created_at: "",
});

describe("extraLabel", () => {
  it("labels extras after a slide as 5a, 5b, ... with the deck's 1-based number", () => {
    expect(extraLabel(4, 0)).toBe("5a");
    expect(extraLabel(4, 1)).toBe("5b");
  });

  it("falls back to a numbered label past the letters", () => {
    expect(extraLabel(0, 26)).toBe("1.27");
  });
});

describe("extrasAfter", () => {
  it("keeps creation order and labels only the extras of that slide", () => {
    const extras = [extra("a", 2), extra("b", 5), extra("c", 2)];
    expect(extrasAfter(extras, 2).map((x) => [x.extra.extra_id, x.label])).toEqual([["a", "3a"], ["c", "3b"]]);
    expect(extrasAfter(extras, 0)).toEqual([]);
  });
});

describe("filmstripEntries", () => {
  it("lists each deck slide followed by its extras", () => {
    const entries = filmstripEntries(3, [extra("x", 1)]);
    expect(entries.map((e) => (e.kind === "deck" ? `deck ${e.index}` : `extra ${e.label}`))).toEqual([
      "deck 0", "deck 1", "extra 2a", "deck 2",
    ]);
  });

  it("is just the deck when there are no extras", () => {
    expect(filmstripEntries(2, []).map((e) => e.kind)).toEqual(["deck", "deck"]);
  });
});

describe("newestExtraAfter", () => {
  it("returns the last extra made after that slide, or none", () => {
    const extras = [extra("a", 2), extra("b", 2), extra("c", 4)];
    expect(newestExtraAfter(extras, 2)?.extra_id).toBe("b");
    expect(newestExtraAfter(extras, 0)).toBeUndefined();
  });
});
