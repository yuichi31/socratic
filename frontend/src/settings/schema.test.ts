import { describe, expect, it } from "vitest";
import {
  activePreset, applyPreset, DEFAULTS, load, merge, PRESETS, sanitize, save, serverPreferences, STORAGE_KEY,
} from "./schema";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
  };
}

describe("settings", () => {
  it("round-trips through storage", () => {
    const store = memoryStore();
    const changed = merge(DEFAULTS, { layout: "chat", voice: { rate: 1.5 }, tools: { sketchpad: false } });
    save(store, changed);
    expect(load(store)).toEqual(changed);
  });

  it("merges a nested change without losing its neighbours", () => {
    const next = merge(DEFAULTS, { voice: { rate: 2 } });
    expect(next.voice).toEqual({ ...DEFAULTS.voice, rate: 2 });
    expect(DEFAULTS.voice.rate).toBe(1.2);
  });

  it("moves whoever had the old standard layout to the new one, and nobody who chose since", () => {
    expect(sanitize({ layout: "split" }).layout).toBe("slides");
    expect(sanitize({ layout: "chat" }).layout).toBe("chat");
    expect(sanitize({ layout: "split", home: { view: "list" } })).toMatchObject({ layout: "split", home: { view: "list" } });
  });
  it("falls back for anything missing, unknown or out of range", () => {
    const s = sanitize({ layout: "cube", splitPct: 999, voice: { rate: "fast", name: "Nobody" }, tutor: { patience: 9 }, look: null });
    expect(s.layout).toBe(DEFAULTS.layout);
    expect(s.splitPct).toBe(74);
    expect(s.voice).toEqual(DEFAULTS.voice);
    expect(s.tutor.patience).toBe(2);
    expect(s.look).toEqual(DEFAULTS.look);
    expect(load(memoryStore({ [STORAGE_KEY]: "{broken" }))).toEqual(DEFAULTS);
  });

  it("holds the map at the angle it was frozen at, and at no other nonsense", () => {
    expect(sanitize({ map: { view: "3d", frozen: true, yaw: 2.4, tilt: 0.3, trees: false } }).map).toEqual({ view: "3d", frozen: true, yaw: 2.4, tilt: 0.3, trees: false });
    expect(sanitize({ map: { view: "4d", frozen: "yes", yaw: "left", tilt: 7 } }).map).toEqual(DEFAULTS.map);
  });

  it("keeps preferences saved under the old keys", () => {
    const s = load(memoryStore({
      "socratic:playbackRate": "1.6", "socratic:voice": "Kore", "socratic:autoFlip": "1", "socratic:darkChat": "1",
    }));
    expect(s.voice).toMatchObject({ rate: 1.6, name: "Kore", advance: true });
    expect(s.look.theme).toBe("dark");
  });

  it("recognises a preset until one of its settings is changed by hand", () => {
    for (const preset of PRESETS) expect(activePreset(applyPreset(DEFAULTS, preset))).toBe(preset.id);
    const chat = applyPreset(DEFAULTS, PRESETS[1]);
    expect(activePreset(merge(chat, { quizzes: { every: 5 } }))).toBeNull();
    expect(activePreset(merge(chat, { look: { signal: "#4fd8eb" } }))).toBe("chat"); // looks aren't part of a preset
  });

  it("starts on the Seminar preset", () => {
    expect(activePreset(DEFAULTS)).toBe("seminar");
  });

  it("tells the server only to write chapter recaps when they will be shown", () => {
    expect(serverPreferences(DEFAULTS).recaps).toBe(false);
    expect(serverPreferences(merge(DEFAULTS, { quizzes: { where: "chapter" } })).recaps).toBe(true);
    expect(serverPreferences(merge(DEFAULTS, { tools: { diagrams: false } })).style?.diagrams).toBe(false);
  });
});
