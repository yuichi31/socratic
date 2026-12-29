// What the student can choose about the sculptures: which, how they turn, and that every one of them is really there.

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanLook, DEFAULT_LOOK, STONES } from "../settings/look";
import { reachAt } from "./block";
import { fitted, type Modelled } from "./figures";
import { FIGURES, FORMS, GREAT, isShape, SHAPES, shapeFor, SOLIDS } from "./shapes";
import { Turning } from "./turning";
import { work } from "./works";

const topic = (title: string, more = {}) => ({ id: title, title, tree: false, ...more }), NAMES = Array.from({ length: 60 }, (_, i) => `Topic ${i}`);
const among = (all: readonly { id: string }[], id: string) => all.some((s) => s.id === id);

describe("which sculpture a topic is", () => {
  it("is one of the kind that was asked for, and the same one every time", () => {
    for (const [shapes, all] of [["forms", FORMS], ["solids", SOLIDS], ["figures", FIGURES]] as const) {
      const got = NAMES.map((n) => shapeFor(topic(n), { shapes, own: {} }));
      expect(got.every((id) => among(all, id))).toBe(true);
      expect(new Set(got).size).toBe(all.length);
      expect(NAMES.map((n) => shapeFor(topic(` ${n.toUpperCase()}`), { shapes, own: {} }))).toEqual(got);
    }
  });
  it("is what was picked for it, whatever the others are", () => {
    const wish = { shapes: "solids", own: { Bayes: "duck", Trees: "no such thing" } } as const;
    expect(shapeFor(topic("Bayes"), wish)).toBe("duck");
    expect(among(SOLIDS, shapeFor(topic("Trees"), wish))).toBe(true);
  });
  it("keeps goals solid, and figures off a hill of skills", () => {
    expect(among(SOLIDS, shapeFor(topic("Build a GPT", { tree: true }), { shapes: "figures", own: {} }))).toBe(true);
    expect(among(FORMS, shapeFor(topic("Matrices", { small: true }), { shapes: "figures", own: {} }))).toBe(true);
  });
});

describe("the figures", () => {
  const load = (id: string) => {
    const b = readFileSync(new URL(`./figures/${id}.bin`, import.meta.url)), [n, faces, columns, rows] = [0, 4, 8, 12].map((o) => b.readUInt32LE(o));
    const at = Float32Array.from({ length: n * 3 }, (_, i) => (b.readInt16LE(16 + Math.floor(i / 3) * 8 + (i % 3) * 2) / 32767) * 1.25), order = Array.from({ length: faces }, (_, i) => b.readUInt16LE(16 + n * 16 + i * 2));
    return { n, order, whole: { mesh: { at, normal: at, open: new Float32Array(n), thick: new Float32Array(n), uv: null, faces: Uint16Array.from(order) }, reach: { columns, rows, at: Float32Array.from(b.subarray(16 + n * 16 + faces * 2), (v) => (v / 255) * 1.25) }, relief: null as never } satisfies Modelled };
  };
  it("are all there, whole, and stand as high as the block", () => {
    for (const { id } of FIGURES) {
      const { n, order, whole } = load(id), ys = whole.mesh.at.filter((_, i) => i % 3 === 1);
      expect(existsSync(new URL(`./figures/${id}.webp`, import.meta.url)), id).toBe(true);
      expect(Math.max(...order), id).toBeLessThan(n);
      expect(whole.reach.at.length, id).toBe(whole.reach.columns * whole.reach.rows);
      expect(Math.min(...ys), id).toBeCloseTo(-1, 2);
      expect(Math.max(...ys), id).toBeCloseTo(1, 2);
    }
  });
  it("shrink until they fit beside each other, with their feet on the ground", () => {
    const { whole } = load("duck"), small = fitted(whole, 0.6), ys = small.mesh.at.filter((_, i) => i % 3 === 1), wide = Math.max(...Array.from({ length: small.mesh.at.length / 3 }, (_, i) => Math.hypot(small.mesh.at[i * 3], small.mesh.at[i * 3 + 2])));
    expect(wide).toBeLessThan(0.64);
    expect(Math.min(...ys)).toBeCloseTo(-1, 2);
    expect(Math.max(...ys)).toBeLessThan(0.5);
    expect(reachAt(small.reach, 0, 0.8)).toBe(0); // there is nothing up there any more
  });
  it("can be hewn out of a rock, and out of the big block", () => {
    const { whole } = load("cat"), of = { at: whole.mesh.at, reach: whole.reach };
    for (const w of [work({ what: "topic", shape: "cat", of, title: "Bayes" }), work({ what: "you", shape: "cat", of }), work({ what: "you", shape: "knot" })]) { expect(w.block.pieces.length).toBeGreaterThan(20); expect(w.block.corners.every(Number.isFinite)).toBe(true); }
  });
});

describe("turning", () => {
  const run = (t: Turning, seconds: number, over: boolean, how: "still" | "little" | "round", calm = false) => { let moves = false; for (let s = 0; s < seconds; s += 0.02) moves = t.step(0.02, over, how, calm); return moves; };
  it("goes all the way round under the pointer, and home when it leaves", () => {
    const t = new Turning();
    run(t, 8, true, "round");
    expect(t.turn).toBeGreaterThan(2 * Math.PI);
    expect(run(t, 6, false, "round")).toBe(false);
    expect(t.turn).toBeCloseTo(0, 1);
  });
  it("turns a little, or not at all, if that was asked for", () => {
    const [little, still] = [new Turning(), new Turning()];
    run(little, 4, true, "little"); run(still, 4, true, "still");
    expect(little.turn).toBeCloseTo(0.75, 1);
    expect(still.turn).toBe(0);
  });
  it("follows the hand, runs on, and looks at you again after a while", () => {
    const t = new Turning();
    t.grab();
    for (let i = 0; i < 20; i++) { t.drag(12, 0.016); t.step(0.016, false, "still", false); }
    const let_go = t.turn;
    expect(let_go).toBeGreaterThan(1.9);
    t.letGo();
    run(t, 0.5, false, "still");
    expect(t.turn).toBeGreaterThan(let_go + 0.2);
    run(t, 14, false, "still");
    expect(Math.abs(t.turn)).toBeLessThan(0.05);
  });
  it("stays where the hand left it when nothing should move by itself", () => {
    const t = new Turning();
    t.grab(); t.drag(100, 0.1); t.letGo();
    const at = t.turn;
    expect(run(t, 5, true, "round", true)).toBe(false);
    expect(t.turn).toBe(at);
  });
});

describe("a look with sculptures in it", () => {
  it("keeps what exists, and nothing else", () => {
    const own = { a: "duck", b: "<script>", c: 4 };
    expect(cleanLook({ figure: "lion", shapes: "figures", turns: "still", stone: "jade", own })).toMatchObject({ figure: "lion", shapes: "figures", turns: "still", stone: "jade", own: { a: "duck" } });
    expect(cleanLook({ figure: "none" }).figure).toBe("none");
    expect(cleanLook({ figure: "sail", shapes: "cars", turns: 7, stone: "cheese", own: "x" })).toEqual(DEFAULT_LOOK); // a sail is for topics
    expect(GREAT.every((g) => isShape(g.id))).toBe(true);
  });
  it("has a colour in the page's styles for every stone, and a picture of every shape", () => {
    const tokens = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8"), swatches = readFileSync(new URL("../styles/settings.css", import.meta.url), "utf8");
    for (const s of STONES) { if (s !== "auto" && s !== "marble") expect(tokens).toContain(`[data-stone="${s}"]`); if (s !== "marble") expect(swatches).toContain(`[data-is="${s}"]`); }
    expect(SHAPES.length).toBeLessThanOrEqual(24); // three rows of eight in shapes.webp
  });
});
