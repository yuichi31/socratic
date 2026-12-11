import { describe, expect, it } from "vitest";
import { modelProfileBadge, SWITCH_HINT } from "./modelProfile";
import type { Health } from "./api";

const models = { teacher_fast: "gemini-4-hydrogen", deep_grader: "gemini-4-hydrogen", stt: null };

describe("modelProfileBadge", () => {
  it("shows nothing before health loads or in expensive mode", () => {
    expect(modelProfileBadge(null)).toBeNull();
    expect(modelProfileBadge({ ok: true, llm_configured: true, speech_configured: true })).toBeNull();
    expect(modelProfileBadge({ ok: true, llm_configured: true, speech_configured: true, model_profile: "expensive" })).toBeNull();
  });

  it("labels the free-tier profile", () => {
    const badge = modelProfileBadge({ ok: true, llm_configured: true, speech_configured: true, model_profile: "free", free_tier: true, models });
    expect(badge?.label).toBe("Free-tier models");
  });

  it("labels the cheap profile and lists only the effective models in the tooltip", () => {
    const badge = modelProfileBadge({ ok: true, llm_configured: true, speech_configured: true, model_profile: "cheap", free_tier: false, models });
    expect(badge?.label).toBe("Test models (cheap)");
    expect(badge?.tooltip.split("\n")).toEqual([
      "teacher_fast: gemini-4-hydrogen",
      "deep_grader: gemini-4-hydrogen",
      SWITCH_HINT,
    ]);
  });

  it("copes with health that has no model map", () => {
    const health: Health = { ok: true, llm_configured: false, speech_configured: false, model_profile: "cheap" };
    expect(modelProfileBadge(health)?.tooltip).toBe(SWITCH_HINT);
  });
});
