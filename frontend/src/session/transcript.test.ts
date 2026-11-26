import { describe, expect, it } from "vitest";
import { appendTutorText, markInterrupted, type TranscriptEntry } from "./transcript";

describe("transcript", () => {
  it("accumulates sentences into one tutor entry per turn", () => {
    let t: TranscriptEntry[] = [{ id: "t1:student", role: "student", text: "why?" }];
    t = appendTutorText(t, "t1", "Because memory.");
    t = appendTutorText(t, "t1", "It is slow.");
    t = appendTutorText(t, "t2", "New turn.");
    expect(t.map((e) => e.text)).toEqual(["why?", "Because memory. It is slow.", "New turn."]);
  });

  it("shows only the heard text after an interruption", () => {
    const t = markInterrupted([{ id: "t1:tutor", role: "tutor", text: "Because memory. It is slow." }], "t1", "Because");
    expect(t[0]).toEqual({ id: "t1:tutor", role: "tutor", text: "Because", interrupted: true });
    expect(markInterrupted(t, "t1", "")[0].text).toBe("…");
  });
});
