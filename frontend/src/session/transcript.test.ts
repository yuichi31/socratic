import { describe, expect, it } from "vitest";
import { appendTutorText, markInterrupted, splitTutorTurn, type TranscriptEntry } from "./transcript";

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

  it("keeps pure narration intact without a question bubble", () => {
    expect(splitTutorTurn("Decode reads every weight from memory. Batching amortizes that cost.")).toEqual({
      narration: "Decode reads every weight from memory. Batching amortizes that cost.",
      question: null,
    });
  });

  it("splits trailing question from narration cleanly", () => {
    expect(splitTutorTurn("Decode is memory-bound on every step. Why does batching improve throughput?")).toEqual({
      narration: "Decode is memory-bound on every step.",
      question: "Why does batching improve throughput?",
    });
  });

  it("keeps short trailing encouragement inside the question bubble", () => {
    expect(splitTutorTurn("Look at the attention matrix. Which dimension scales linearly with sequence length? Take your time.")).toEqual({
      narration: "Look at the attention matrix.",
      question: "Which dimension scales linearly with sequence length? Take your time.",
    });
  });

  it("groups consecutive linked trailing questions together", () => {
    expect(splitTutorTurn("Notice how KV caches accumulate. Which part grows per token? Why does that fill HBM?")).toEqual({
      narration: "Notice how KV caches accumulate.",
      question: "Which part grows per token? Why does that fill HBM?",
    });
  });

  it("handles pure question turns with empty narration", () => {
    expect(splitTutorTurn("What happens if we double the batch size? Think about bandwidth.")).toEqual({
      narration: "",
      question: "What happens if we double the batch size? Think about bandwidth.",
    });
  });

  it("keeps an earlier rhetorical question inside narration when followed by explanation", () => {
    expect(
      splitTutorTurn("Why care about KV caching? It saves earlier keys and values. That avoids recomputing the whole prefix."),
    ).toEqual({
      narration: "Why care about KV caching? It saves earlier keys and values. That avoids recomputing the whole prefix.",
      question: null,
    });
  });

  it("preserves abbreviations and decimal numbers across split boundaries", () => {
    expect(splitTutorTurn("Compare prefill vs. decode (e.g. 1.5× larger batch). Which step is compute-bound?")).toEqual({
      narration: "Compare prefill vs. decode (e.g. 1.5× larger batch).",
      question: "Which step is compute-bound?",
    });
  });
});
