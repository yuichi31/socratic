import { describe, expect, it } from "vitest";
import type { PublicItem } from "../../api";
import { buildSubmission, isAnswered, templateSegments } from "./draft";

const item = (over: Partial<PublicItem>): PublicItem => ({
  id: "q1", kind: "short_answer", prompt: "p", difficulty: 1, template: "", code: false, hide_slide: false, blank_ids: [], ...over,
});

describe("templateSegments", () => {
  it("splits around each blank", () => {
    expect(templateSegments("KV grows ___ and attention is ___.")).toEqual(["KV grows ", " and attention is ", "."]);
    expect(templateSegments("___")).toEqual(["", ""]);
  });
});

describe("isAnswered", () => {
  it("needs every blank filled", () => {
    const fb = item({ kind: "fill_blank", blank_ids: ["b1", "b2"] });
    expect(isAnswered(fb, { text: "", blanks: { b1: "x" } }, false)).toBe(false);
    expect(isAnswered(fb, { text: "", blanks: { b1: "x", b2: "y" } }, false)).toBe(true);
  });
  it("uses the drawing for sketch items", () => {
    expect(isAnswered(item({ kind: "whiteboard" }), undefined, true)).toBe(true);
    expect(isAnswered(item({ kind: "teach_back" }), { text: "", blanks: {}, audio: new Blob(["a"]) }, false)).toBe(true);
  });
});

describe("buildSubmission", () => {
  it("sends only the fields each kind uses", async () => {
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const items = [
      item({ id: "a", kind: "short_answer" }),
      item({ id: "b", kind: "fill_blank", blank_ids: ["b1"] }),
      item({ id: "c", kind: "whiteboard" }),
      item({ id: "d", kind: "teach_back" }),
    ];
    const out = await buildSubmission(
      items,
      { a: { text: "because", blanks: {} }, b: { text: "", blanks: { b1: "linearly" } },
        d: { text: "", blanks: {}, audio: new Blob(["x"], { type: "audio/webm;codecs=opus" }) } },
      { c: { exportPng: async () => png }, d: { exportPng: async () => null } },
    );
    expect(out.a).toEqual({ text: "because" });
    expect(out.b).toEqual({ blanks: { b1: "linearly" } });
    expect(out.c.png).toBe("iVBORw==");
    expect(out.d).toEqual({ audio: "eA==", audio_mime: "audio/webm" });
  });
});

describe("multiple choice", () => {
  it("counts as answered once an option is chosen (option 0 included) and sends the index", async () => {
    const mcq = item({ kind: "mcq", options: ["a", "b", "c", "d"] });
    expect(isAnswered(mcq, { text: "", blanks: {} }, false)).toBe(false);
    expect(isAnswered(mcq, { text: "", blanks: {}, choice: 0 }, false)).toBe(true);
    const out = await buildSubmission([mcq], { q1: { text: "", blanks: {}, choice: 2 } }, {});
    expect(out).toEqual({ q1: { choice: 2 } });
    expect(await buildSubmission([mcq], {}, {})).toEqual({ q1: {} });
  });
});
