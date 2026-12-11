import { describe, expect, it } from "vitest";
import { redoOutcome, withVersion } from "./slideRedo";

describe("withVersion", () => {
  it("leaves the URL alone until the slide has been redrawn", () => {
    expect(withVersion("/api/projects/p/slides/3.png", 0)).toBe("/api/projects/p/slides/3.png");
  });

  it("adds a version query after a redo so the browser fetches the new image", () => {
    expect(withVersion("/api/projects/p/slides/3.png", 2)).toBe("/api/projects/p/slides/3.png?v=2");
  });
});

describe("redoOutcome", () => {
  it("reads the generation stages as running, done or failed", () => {
    expect(redoOutcome({ stage: "queued" })).toBe("running");
    expect(redoOutcome({ stage: "writing" })).toBe("running");
    expect(redoOutcome({ stage: "saving" })).toBe("running");
    expect(redoOutcome({ stage: "done" })).toBe("done");
    expect(redoOutcome({ stage: "failed" })).toBe("failed");
  });
});
