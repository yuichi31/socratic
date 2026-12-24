import { describe, expect, it } from "vitest";
import {
  answeredQuestions, appendTutorText, enterSlide, markInterrupted, markOutcome, openQuestion, splitTutorTurn,
  type TranscriptEntry,
} from "./transcript";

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

describe("the lesson thread", () => {
  const tutor = (turn: string, text: string): TranscriptEntry => ({ id: `${turn}:tutor`, role: "tutor", text });
  const student = (turn: string, text: string): TranscriptEntry => ({ id: `${turn}:student`, role: "student", text });

  it("continues a reply below a slide that arrived in the middle of it", () => {
    let t = appendTutorText([], "t1", "First.");
    t = enterSlide(t, 4);
    t = appendTutorText(t, "t1", "Second.");
    t = appendTutorText(t, "t1", "Third.");
    expect(t.map((e) => [e.id, e.text])).toEqual([["t1:tutor", "First."], ["slide:1:4", ""], ["t1:tutor:2", "Second. Third."]]);
    expect(markInterrupted(t, "t1", "First").map((e) => e.id)).toEqual(["t1:tutor", "slide:1:4"]);
  });

  it("keeps one marker while flipping through slides", () => {
    let t = enterSlide([], 0);
    t = enterSlide(enterSlide(enterSlide(t, 1), 2), 2);
    expect(t.map((e) => e.slideIndex)).toEqual([2]);
    t = enterSlide(enterSlide(appendTutorText(t, "t1", "Hi."), 3), 2); // there and back without talking
    expect(t.map((e) => e.role)).toEqual(["slide", "tutor"]);
  });

  it("knows which question is open", () => {
    const asked = [tutor("t1", "Look here. What grows?")];
    expect(openQuestion(asked)?.id).toBe("t1:tutor");
    expect(openQuestion([...asked, { id: "c1", role: "check", text: "" }])?.id).toBe("t1:tutor");
    expect(openQuestion([...asked, student("t2", "The cache")])).toBeNull();
    expect(openQuestion(enterSlide(asked, 3))).toBeNull();
    expect(openQuestion([tutor("t1", "No question here.")])).toBeNull();
  });

  it("puts the outcome on the question that was answered", () => {
    const thread = markOutcome([tutor("t1", "What grows?"), student("t2", "Compute"), tutor("t2", "Not quite. What is stored?")], "t2", "incorrect");
    expect(thread[0].outcome).toBe("incorrect");
    expect(thread[2].outcome).toBeUndefined();
    expect(answeredQuestions(thread)).toEqual([{ question: "What grows?", outcome: "incorrect" }]);
    expect(markOutcome([tutor("t1", "A statement."), student("t2", "ok")], "t2", "correct")[0].outcome).toBeUndefined();
  });
});
