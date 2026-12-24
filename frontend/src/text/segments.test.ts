import { describe, expect, it } from "vitest";
import { segments } from "./segments";

describe("segments", () => {
  it("finds code, bold and math", () => {
    expect(segments("Use `softmax` on $d_k$, **not** x")).toEqual([
      { kind: "text", text: "Use " }, { kind: "code", text: "softmax" }, { kind: "text", text: " on " },
      { kind: "math", text: "d_k" }, { kind: "text", text: ", " }, { kind: "bold", text: "not" }, { kind: "text", text: " x" },
    ]);
  });
  it("leaves prices alone", () => {
    expect(segments("It costs $5 now and $10 later")).toEqual([{ kind: "text", text: "It costs $5 now and $10 later" }]);
  });
});
