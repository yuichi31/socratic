import { describe, expect, it } from "vitest";
import { plural, slideHeadline, topicTitle } from "./text";

describe("names on screen", () => {
  it("finds the headline under a generated slide's label", () => {
    expect(slideHeadline("CHAPTER 2 · MECHANISM\nScaled dot products become weights\nmore")).toBe("Scaled dot products become weights");
    expect(slideHeadline("Prerequisites\n▶ You should know")).toBe("Prerequisites");
    expect(slideHeadline("KV")).toBe("KV");
    expect(slideHeadline(undefined)).toBe("");
    expect(slideHeadline("x".repeat(200))).toHaveLength(90);
  });
  it("doesn't show a timestamp as a title", () => {
    expect(topicTitle("1790372225066")).toBe("Untitled deck");
    expect(topicTitle("CS 101")).toBe("CS 101");
  });
  it("counts", () => expect([plural(1, "card"), plural(3, "card")]).toEqual(["1 card", "3 cards"]));
});
