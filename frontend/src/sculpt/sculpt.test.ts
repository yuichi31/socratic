import { describe, expect, it } from "vitest";
import { backdropOf, sun } from "./backdrop";
import { Figure } from "./figure";
import { formOf, socrates, solid, solidFor } from "./forms";
import { finished, HIGH, planesOf, ROUND } from "./planes";
import { ends, SIDES, SLICES, type Radii } from "./slices";

const TOPICS = ["Why bond prices fall", "Self-attention", "Bayes", "Fourier series", "Game theory", "Photosynthesis", "Maps", "Softmax", "Chain rule", "Entropy", "Slopes", "Tokens"];
const widest = (r: Radii) => r.reduce((a, b) => Math.max(a, b), 0);
const run = (f: Figure, seconds: number) => { for (let t = 0; t < seconds; t += 0.02) f.step(0.02); };

describe("forms", () => {
  it("gives a topic the same form every time, whatever its capitals, and not all of them the same", () => {
    expect(formOf("Bayes")).toBe(formOf(" bayes "));
    expect(new Set(TOPICS.map((t) => widest(formOf(t)).toFixed(3))).size).toBeGreaterThan(TOPICS.length / 2);
  });

  it("keeps every form inside the same frame, with stone all the way up", () => {
    for (const r of [socrates(), ...TOPICS.map(formOf), ...[0, 1, 2, 3, 4].map(solid)]) {
      expect(widest(r)).toBeLessThan(0.7);
      expect(r.every((v) => v >= 0 && Number.isFinite(v))).toBe(true);
      const [low, high] = ends(r);
      for (let i = low; i <= high; i++) expect(r[i * SIDES]).toBeGreaterThan(0);
    }
  });

  it("cuts Plato's solids so that they look the same after a turn", () => {
    // Standing on a corner: the octahedron has four sides round its middle, the dodecahedron three-fold ones.
    const same = (r: Radii, folds: number) => { for (let i = 0; i < SLICES; i += 7) for (let j = 0; j < SIDES; j += 5) expect(r[i * SIDES + j]).toBeCloseTo(r[i * SIDES + ((j + SIDES / folds) % SIDES)], 3); };
    same(solid(2), 4);
    same(solid(4), 3);
    expect(solidFor("Train a small GPT")).toBe(solidFor("train a small gpt"));
  });
});

describe("planes", () => {
  it("sets a form out in few flat planes that meet at its own surface", () => {
    const of = socrates(), { corners, radii } = planesOf(of), [low, high] = ends(of);
    expect(corners).toHaveLength((HIGH + 1) * ROUND * 2);
    for (let i = low; i <= high; i++) for (let j = 0; j < SIDES; j++) expect(radii[i * SIDES + j]).toBeGreaterThan(0); // no gap between two planes
    expect(corners[0]).toBeCloseTo(Math.max(0.03, of[low * SIDES]), 5);
    expect(planesOf(of)).toBe(planesOf(of));
  });

  it("is smooth from the top down to the share that is known", () => {
    const out = new Float32Array(SLICES), front = finished(out, 0, SLICES - 1, 0.5);
    expect(front).toBeGreaterThan(SLICES * 0.35);
    expect(front).toBeLessThan(SLICES * 0.6);
    expect(out[SLICES - 1]).toBe(1);
    expect(out[0]).toBe(0);
    expect(finished(out, 0, SLICES - 1, 1)).toBe(-1);
    expect(out.every((v) => v === 1)).toBe(true);
  });
});

describe("a figure", () => {
  it("turns into the next form and rests there", () => {
    const f = new Figure();
    f.show(socrates(), 1, true);
    f.show(formOf("Bayes"), 1);
    f.step(0.3);
    expect(f.settled).toBe(false);
    expect(f.partOf(socrates())).toBeGreaterThan(0);
    run(f, 6);
    expect(f.settled).toBe(true);
    expect([...f.now.slice(0, 50)]).toEqual([...formOf("Bayes").slice(0, 50)]);
    expect(f.step(0.02)).toBe(false); // nothing left to draw
  });

  it("gets smoother when more is known, without jumping", () => {
    const f = new Figure();
    f.show(formOf("Bayes"), 0.2, true);
    f.show(formOf("Bayes"), 0.8);
    f.step(0.02);
    expect(f.share).toBeLessThan(0.3);
    run(f, 6);
    expect(f.share).toBe(0.8);
  });

  it("comes together from the ground up", () => {
    const f = new Figure();
    f.show(socrates(), 1, true);
    f.arrive();
    run(f, 0.7);
    expect(f.solid[0]).toBeGreaterThan(f.solid[SLICES - 1]);
    run(f, 3);
    expect(f.whole).toBe(true);
    expect(f.lift.every((v) => v === 0)).toBe(true);
  });

  it("is drawn once more when it was changed at once", () => {
    const f = new Figure();
    f.show(socrates(), 1, true);
    f.step(0.02);
    f.show(formOf("Bayes"), 0.5, true);
    expect(f.step(0.02)).toBe(true);
    expect(f.step(0.02)).toBe(false);
  });
});

it("draws every shape behind a sculpture with as many points, so one can turn into another", () => {
  const points = (s: string) => s.split(",").length;
  for (const s of [...TOPICS.map((t) => backdropOf(t)), ...[0, 1, 2, 3, 4].map((n) => backdropOf("A goal", n))]) expect(points(s)).toBe(points(sun));
});
