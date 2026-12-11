import { describe, expect, it } from "vitest";
import type { ReviewCard } from "../api";
import { nextCard, progressLabel, ratingForKey } from "./review";

const card = (id: string): ReviewCard => ({
  card_id: id,
  project_id: "p",
  project_title: "Deck",
  chapter_id: null,
  concept: "",
  front: "",
  back: "",
  source: "slide_check",
  previews: { again: "10m", hard: "1d", good: "1d", easy: "4d" },
  due_at: "",
  interval_days: 0,
  ease: 2.5,
  reps: 0,
  lapses: 0,
});

describe("review queue", () => {
  const queue = [card("a"), card("b")];

  it("walks the queue and ends after the last card", () => {
    expect(nextCard(queue, 0)?.card_id).toBe("a");
    expect(nextCard(queue, 1)?.card_id).toBe("b");
    expect(nextCard(queue, 2)).toBeNull();
    expect(nextCard([], 0)).toBeNull();
    expect(nextCard(queue, -1)).toBeNull();
  });

  it("labels progress as the card being answered out of the total", () => {
    expect(progressLabel(2, 12)).toBe("3 / 12");
    expect(progressLabel(11, 12)).toBe("12 / 12");
  });

  it("maps keys 1-4 to the four ratings and ignores other keys", () => {
    expect(ratingForKey("1")).toBe("again");
    expect(ratingForKey("2")).toBe("hard");
    expect(ratingForKey("3")).toBe("good");
    expect(ratingForKey("4")).toBe("easy");
    expect(ratingForKey("5")).toBeNull();
    expect(ratingForKey(" ")).toBeNull();
  });
});
