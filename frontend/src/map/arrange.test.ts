import { describe, expect, it } from "vitest";
import type { KnowledgeMapData, MapConcept } from "../api";
import { arrange, DOT, hull, wrap } from "./arrange";

const concept = (id: string, name = id): MapConcept => ({ id, name, places: [], score: 0, attempts: 0, tier: "new", mistakes: [] });
const measure = (text: string) => text.length * 8.4;
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

function example(): KnowledgeMapData {
  const a = ids("consistent hashing ", 14), b = ids("market yield ", 9), c = ids("delta ", 7);
  return {
    topics: [
      { project_id: "a", title: "Caching strategies", concepts: a },
      { project_id: "b", title: "Why bond prices fall", concepts: [...b, "shared"] },
      { project_id: "c", title: "Black-Scholes", concepts: ["shared", ...c] },
    ],
    concepts: [...a, ...b, ...c, "shared"].map((id) => concept(id)),
    links: [{ a: a[3], b: b[2], kind: "like", why: "" }],
  };
}

describe("arranging the knowledge map", () => {
  it("keeps every label readable", () => {
    const { spots } = arrange(example(), measure);
    const all = [...spots.values()];
    for (const a of all) for (const b of all) {
      if (a.id >= b.id) continue;
      const ox = (a.w + b.w) / 2 - Math.abs(a.x - b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(Math.min(ox, oy), `${a.id} over ${b.id}`).toBeLessThan(6); // the boxes have more air than that around the text
    }
  });

  it("puts a shared idea between its topics, nearer to both than their other ideas are to each other", () => {
    const { spots } = arrange(example(), measure);
    const middle = (prefix: string) => {
      const mine = [...spots.values()].filter((s) => s.id.startsWith(prefix));
      return { x: mine.reduce((s, p) => s + p.x, 0) / mine.length, y: mine.reduce((s, p) => s + p.y, 0) / mine.length };
    };
    const b = middle("market"), c = middle("delta"), s = spots.get("shared")!, far = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
    expect(Math.max(far(s, b), far(s, c))).toBeLessThan(far(b, c));
  });

  it("draws the same map for the same knowledge, with everything inside it", () => {
    const one = arrange(example(), measure), two = arrange(example(), measure);
    expect([...one.spots.values()]).toEqual([...two.spots.values()]);
    const { box } = one;
    for (const p of [...[...one.spots.values()], ...one.islands.map((i) => i.label)]) {
      expect(p.x > box.x && p.x < box.x + box.w && p.y - DOT > box.y && p.y < box.y + box.h).toBe(true);
    }
  });

  it("copes with a single concept", () => {
    const { islands, box } = arrange({ topics: [{ project_id: "a", title: "One", concepts: ["x"] }], concepts: [concept("x")], links: [] }, measure);
    expect(islands[0].path).not.toContain("NaN");
    expect(box.w).toBeGreaterThan(0);
  });
});

it("wraps long names and keeps short ones whole", () => {
  expect(wrap("KV cache")).toEqual(["KV cache"]);
  expect(wrap("Quadratic vs. linear decode cost")).toEqual(["Quadratic vs.", "linear decode", "cost"]);
});
it("finds the outline of points", () => expect(hull([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 4 }, { x: 0, y: 4 }])).toHaveLength(4));
