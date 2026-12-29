import { describe, expect, it } from "vitest";
import { activeLook, cleanLook, DEFAULT_LOOK, luminance, onSignal, READY_LOOKS, SIGNALS } from "./look";

const against = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

describe("the signal", () => {
  it("can be read on, whatever colour the student picks", () => {
    const own = Array.from({ length: 216 }, (_, i) => `#${[i % 6, Math.floor(i / 6) % 6, Math.floor(i / 36)].map((n) => (n * 51).toString(16).padStart(2, "0")).join("")}`);
    for (const colour of [...SIGNALS.map((s) => s.value), ...own]) expect(against(colour, onSignal(colour)), colour).toBeGreaterThan(4.5);
  });
});

describe("cleanLook", () => {
  it("falls back to the default, value by value", () => {
    expect(cleanLook(undefined)).toEqual(DEFAULT_LOOK);
    expect(cleanLook({ signal: "red; background: url(x)", tone: "loud", corners: "round", black: "yes" })).toEqual({ ...DEFAULT_LOOK, corners: "round" });
    expect(cleanLook({ signal: "#ABCDEF" }).signal).toBe("#abcdef");
  });

  it("keeps what was chosen before there was a look to take apart", () => {
    const old = cleanLook({ theme: "dark", ink: "plum", reading: "serif", textSize: "l", calm: true });
    expect(old).toMatchObject({ theme: "dark", textSize: "l", motion: "off", reading: "sans" }); // the book face was the default, not a choice
    expect(cleanLook({ ink: "blue", reading: "legible" }).reading).toBe("legible");
  });
});

describe("ready-made looks", () => {
  it("are recognised, and leave text size and motion alone", () => {
    expect(activeLook(DEFAULT_LOOK)).toBe("bench");
    for (const r of READY_LOOKS) {
      expect(activeLook({ ...DEFAULT_LOOK, textSize: "xl", motion: "off", ...r.look })).toBe(r.id);
      expect(Object.keys(r.look)).not.toContain("textSize");
    }
    expect(activeLook({ ...DEFAULT_LOOK, tone: "warm", contrast: "high" })).toBeNull();
  });
});
