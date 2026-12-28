import { describe, expect, it } from "vitest";
import { ago, plural, slideHeadline, topicTitle } from "./text";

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
  it("says how long ago", () => {
    const now = Date.parse("2026-06-30T12:00:00Z"), at = (days: number) => ago(new Date(now - days * 86_400_000).toISOString(), now);
    expect([0.2, 1.5, 6, 21, 90].map(at)).toEqual(["today", "yesterday", "6 days ago", "3 weeks ago", "3 months ago"]);
    expect(ago(null)).toBe("a while ago");
  });
});
