import { describe, expect, it } from "vitest";
import type { TreeSkill } from "../api";
import { chance, DOT, grow, LINE, settle } from "./grow";

const measure = (t: string) => t.length * 8.4;

function skills(needs: Record<string, string[]>): TreeSkill[] {
  const level = (id: string): number => 1 + Math.max(-1, ...needs[id].map(level));
  return Object.keys(needs)
    .map((id) => ({ id, name: id, gist: "", concepts: [], needs: needs[id], missing: [], level: level(id), score: 0, tier: "new" as const, because: null, via: null, ready: true, project_id: null, met: [], test: null }))
    .sort((a, b) => a.level - b.level);
}
const GPT = skills({
  Tokens: [], "Dot products": [], Softmax: [], Slopes: [], Embeddings: ["Tokens", "Dot products"], "Chain rule": ["Slopes"], "Cross-entropy": ["Softmax"],
  Attention: ["Embeddings", "Softmax"], Backpropagation: ["Chain rule"], "Causal mask": ["Attention"], "Multi-head attention": ["Attention"],
  "Gradient descent": ["Backpropagation", "Cross-entropy"], "Transformer block": ["Multi-head attention", "Causal mask"], Sampling: ["Causal mask"],
  "Train a small GPT": ["Transformer block", "Gradient descent", "Sampling"],
});
/** Any tree the server can send: every skill leads to the last one. */
function random(seed: number): TreeSkill[] {
  const n = 6 + Math.floor(chance("n", seed) * 12), needs: Record<string, string[]> = {};
  const names = Array.from({ length: n }, (_, i) => `Skill number ${String.fromCharCode(65 + i)}`);
  names.forEach((name, i) => (needs[name] = i < 3 ? [] : [...new Set([0, 1].map((k) => names[Math.floor(chance(name, seed * 7 + k) * i)]))]));
  const last = names[n - 1], used = new Set(Object.values(needs).flat());
  needs[last] = [...new Set([...needs[last], ...names.slice(0, -1).filter((x) => !used.has(x))])];
  return skills(needs);
}

describe("settle", () => {
  it("keeps the gaps and moves things as little as it can", () => {
    expect(settle([0, 0, 0], [10, 10])).toEqual([-10, 0, 10]);
    expect(settle([0, 50, 52], [10, 10])).toEqual([0, 46, 56]);
    expect(settle([5], [])).toEqual([5]);
  });
});

describe("a tree", () => {
  it("stands on the ground with its goal on top, and grows the same way every time", () => {
    const a = grow(GPT, measure);
    expect(JSON.stringify([...a.buds])).toBe(JSON.stringify([...grow(GPT, measure).buds]));
    const y = (id: string) => a.buds.get(id)!.y;
    for (const s of GPT) for (const n of s.needs) expect(y(s.id)).toBeLessThan(y(n) - 40);
    expect(Math.min(...[...a.buds.values()].map((b) => b.y))).toBe(y("Train a small GPT"));
    expect(a.branches.filter((b) => b.from === null).map((b) => b.to).sort()).toEqual(["Dot products", "Slopes", "Softmax", "Tokens"]);
  });

  it.each(Array.from({ length: 30 }, (_, i) => i))("has room for every name (%i)", (seed) => {
    const { buds, box } = grow(seed ? random(seed) : GPT, measure);
    const goal = Math.min(...[...buds.values()].map((b) => b.y));
    const boxes = [...buds.values()].map((b) => {
      const tall = Math.max(DOT, (b.lines.length * LINE) / 2);
      return b.y === goal ? { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y - 70, y1: b.y + b.r }
        : { x0: b.side < 0 ? b.x - b.r - b.w : b.x - b.r, x1: b.side < 0 ? b.x + b.r : b.x + b.r + b.w, y0: b.y - tall, y1: b.y + tall };
    });
    boxes.forEach((a, i) => {
      expect(a.x0).toBeGreaterThan(box.x);
      expect(a.x1).toBeLessThan(box.x + box.w);
      expect(a.y0).toBeGreaterThan(box.y);
      for (const b of boxes.slice(i + 1)) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
    });
  });

  it("is thicker where more grows out of it", () => {
    const { branches } = grow(GPT, measure);
    const foot = (id: string) => {
      const pts = branches.find((b) => b.id === `ground ${id}`)!.shape.slice(1, -1).split("L").map((p) => p.split(" ").map(Number));
      return Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    };
    expect(foot("Softmax")).toBeGreaterThan(foot("Slopes")); // it carries attention and the loss
  });
});
