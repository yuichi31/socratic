import { describe, expect, it } from "vitest";
import { countWords, delays, markShown, pieces, queue, wordsShown } from "./words";

describe("inking words in", () => {
  it("keeps every character and counts formulas, code and bold as one word", () => {
    const text = "The price is **not fixed** at $x + 1$ or `a b` today.";
    expect(pieces(text).filter((p) => p.kind === "space" || p.kind === "text").map((p) => p.text).join("")).toBe("The price is  at  or  today.");
    expect(countWords(text)).toBe(9);
    expect(pieces(text).filter((p) => p.word !== null).map((p) => p.word)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("only delays the words that are new, and never makes a long passage slow", () => {
    expect([...delays(5, 3)]).toEqual([[3, 0], [4, 34]]);
    expect(delays(4, 4).size).toBe(0);
    expect(Math.max(...delays(400, 0).values())).toBeLessThanOrEqual(1500);
  });
  it("starts a sentence when the one before it is written, but never waits long", () => {
    const first = queue("q", delays(10, 0), 1000);
    const second = queue("q", delays(12, 10), 1100);
    expect(second.get(10)!).toBeGreaterThan(first.get(9)! - 100);
    expect(queue("q", delays(13, 12), 9000).get(12)).toBe(0);
    queue("long", delays(400, 0), 0);
    queue("long", delays(800, 400), 0);
    expect(queue("long", delays(801, 800), 0).get(800)).toBeLessThanOrEqual(1400);
  });
  it("remembers what was shown and never forgets some of it", () => {
    markShown("t1", 12);
    markShown("t1", 5);
    expect(wordsShown("t1")).toBe(12);
    expect(wordsShown("other")).toBe(0);
  });
});
