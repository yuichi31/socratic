import { describe, expect, it } from "vitest";
import { stayMs } from "./pacing";

describe("moving on by itself", () => {
  it("only pauses after a reply that was heard", () => {
    expect(stayMs("word ".repeat(200), true)).toBe(3000);
  });
  it("leaves time to read a reply that made no sound", () => {
    expect(stayMs("word ".repeat(100), false)).toBe(30_000);
    expect(stayMs("", false)).toBe(3000);
    expect(stayMs("word ".repeat(5000), false)).toBe(60_000);
  });
});
