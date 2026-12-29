import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "../session/transcript";
import { askAboutLine, letter, marginRefs } from "./refs";

const e = (id: string, role: TranscriptEntry["role"], slideIndex?: number) => ({ id, role, text: "", slideIndex }) as TranscriptEntry;

describe("marginRefs", () => {
  it("counts letters on each slide, and goes on with them when the student comes back", () => {
    const refs = marginRefs([e("s1", "slide", 0), e("a", "tutor"), e("b", "student"), e("s2", "slide", 2), e("c", "tutor"), e("back", "slide", 0), e("d", "check")]);
    expect([...refs]).toEqual([["a", "1a"], ["b", "1b"], ["c", "3a"], ["d", "1c"]]);
  });

  it("leaves out slides and stage directions", () => {
    expect(marginRefs([e("s", "slide", 0), e("x", "aside")]).size).toBe(0);
  });

  it("goes on after z", () => expect([0, 25, 26, 27, 52].map(letter)).toEqual(["a", "z", "aa", "ab", "ba"]));
});

describe("askAboutLine", () => {
  it("quotes the first words, without markup", () => {
    expect(askAboutLine("The **price** falls because the coupon is fixed while new bonds pay more.")).toBe("About “The price falls because the coupon is fixed while…”: ");
    expect(askAboutLine("Why?")).toBe("About “Why?”: ");
  });
});
