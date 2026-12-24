import { describe, expect, it } from "vitest";
import { plain } from "./api";

describe("server errors", () => {
  it("become a sentence, without codes or dumps", () => {
    expect(plain("GEMINI_API_KEY is not set")).toBe("GEMINI_API_KEY is not set.");
    expect(plain("Try again in a minute.")).toBe("Try again in a minute.");
    expect(plain([{ loc: ["body", "prompt"], msg: "field required" }])).toBe("The app couldn't do that.");
    expect(plain("")).toBe("The app couldn't do that.");
  });
});
