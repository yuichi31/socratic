import { describe, expect, it } from "vitest";
import recorded from "../../demo/data/knowledge.json";
import type { Folder, KnowledgeMapData, SkillTreeData, TreeSkill } from "../api";
import { BEAD, layOut, LINE, rings } from "./land";
import { fit, hold, Lens, round } from "./view";

const map = recorded as unknown as KnowledgeMapData;
const skill = (id: string, level: number, needs: string[]): TreeSkill => ({
  id, name: `Skill ${id}`, gist: "", concepts: [], needs, missing: [], level, score: 0, tier: "new", because: null, via: null, ready: !needs.length, project_id: null, met: [], test: null,
});
const tree: SkillTreeData = {
  tree_id: "t", goal: "Get there", title: "Get there", next_id: "a", solid: 0, placed: false, unknown: 0,
  skills: [skill("a", 0, []), skill("b", 0, []), skill("c", 1, ["a", "b"]), skill("d", 1, ["b"]), skill("e", 2, ["c", "d"])],
};
const folders: Folder[] = [{ folder_id: "f", name: "Finance", color: 1, items: map.topics.slice(0, 2).map((t) => t.project_id) }];

describe("rings", () => {
  it.each([1, 5, 8, 9, 20, 40])("has a place for each of %i, none on top of another, all of them on the plot", (n) => {
    const { seats, r } = rings(n);
    expect(seats).toHaveLength(n);
    for (const [i, a] of seats.entries()) { expect(Math.hypot(a.x, a.y)).toBeLessThan(r - BEAD); for (const b of seats.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BEAD * 2 + LINE); }
  });
});

describe("laying out the garden", () => {
  const land = layOut(map, [tree], folders);
  const plots = (l: typeof land) => [...l.isles, ...l.groves], on = (p: { x: number; y: number }, q: { x: number; y: number; r: number }) => Math.hypot(p.x - q.x, p.y - q.y) < q.r;
  it("gives every idea a place on a plot of its own topic", () => {
    expect(new Set(land.beads.keys())).toEqual(new Set(map.concepts.map((c) => c.id)));
    for (const b of land.beads.values()) expect(on(b, land.isles[b.isles[0]]), b.id).toBe(true);
  });
  it("keeps plots apart", () => {
    for (const [i, a] of plots(land).entries()) for (const b of plots(land).slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.id} ${b.id}`).toBeGreaterThan(a.r + b.r);
  });
  it("puts what is in one folder side by side", () => {
    const [a, b] = folders[0].items.map((id) => land.isles.find((i) => i.id === id)!);
    expect([a.color, b.color]).toEqual([1, 1]);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan((a.r + b.r) * 1.35);
  });
  it("is the same every time it is opened", () => {
    expect([...layOut(map, [tree], folders).beads.values()].map((b) => [b.x, b.y])).toEqual([...land.beads.values()].map((b) => [b.x, b.y]));
  });
  it("has a plot for a tree, with its goal in the middle and its skills round it", () => {
    const [grove] = land.groves, goal = grove.sprouts.find((s) => s.goal)!;
    expect(grove.sprouts.map((s) => s.id).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect([goal.id, goal.x, goal.y]).toEqual(["e", grove.x, grove.y]);
  });
  it("counts what two plots have in common", () => {
    for (const t of land.ties) { expect(t.a).toBeLessThan(t.b); expect(t.count).toBeGreaterThan(0); expect(plots(land)[t.b]).toBeDefined(); }
  });
  it.each([1, 2, 3, 4, 5, 6])("holds up for any set of topics (%i)", (seed) => {
    let n = seed * 9973;
    const roll = (to: number) => (n = (n * 48271) % 2147483647) % to;
    const topics = Array.from({ length: 2 + roll(9) }, (_, t) => ({ project_id: `p${t}`, title: `Topic ${t}`, concepts: Array.from({ length: 1 + roll(9) }, (_, c) => `p${t}c${c}`) }));
    const concepts = topics.flatMap((t) => t.concepts.map((id) => ({ id, name: `Idea ${id}`, places: [{ project_id: t.project_id }], score: 0, attempts: 0, tier: (["new", "shaky", "growing", "solid"] as const)[roll(4)], mistakes: [] })));
    const any = { topics, concepts, links: Array.from({ length: 6 }, () => ({ a: concepts[roll(concepts.length)].id, b: concepts[roll(concepts.length)].id, kind: "like", why: "" })) } as unknown as KnowledgeMapData;
    const made = layOut(any, [tree], []);
    for (const [i, a] of plots(made).entries()) for (const b of plots(made).slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan((a.r + b.r) * 0.99);
  });
  it("copes with nothing at all", () => {
    expect(layOut({ topics: [], concepts: [], links: [] }, [], []).isles).toEqual([]);
  });
});

describe("looking at it", () => {
  it("walks round just far enough to see what is behind a sculpture", () => {
    expect(round(0.3, Math.sin(0.4), Math.cos(0.4))).toBeCloseTo(0.3); // already in front
    for (const at of [2, -2, 3.1]) {
      const yaw = round(0, Math.sin(at), Math.cos(at)), close = Math.sin(at) * Math.sin(yaw) + Math.cos(at) * Math.cos(yaw);
      expect(close).toBeGreaterThan(0.5);
      expect(Math.abs(yaw)).toBeLessThan(Math.PI);
    }
  });
  const eye = 2000, looks = [{ yaw: 0, tilt: 0 }, { yaw: -0.38, tilt: 0.8 }, { yaw: 2, tilt: 0.45 }];
  it.each(looks)("finds the ground under a place on the screen (%o)", (angle) => {
    const lens = new Lens({ x: 30, y: -20, k: 0.9, ...angle }, 1000, 700, eye), p = { x: 140, y: 90 }, seen = lens.at(p.x, p.y);
    expect(lens.ground(seen.x, seen.y).x).toBeCloseTo(p.x, 3);
    expect(lens.ground(seen.x, seen.y).y).toBeCloseTo(p.y, 3);
  });
  it.each(looks)("shows everything when asked to (%o)", (angle) => {
    const pts = [{ x: -400, y: -300 }, { x: 500, y: 200, z: 160 }, { x: 0, y: 350 }], lens = new Lens(fit(pts, angle, 1000, 700, eye, [40, 40, 40, 40]), 1000, 700, eye);
    for (const p of pts) {
      const at = lens.at(p.x, p.y, p.z);
      expect(at.x).toBeGreaterThan(20); expect(at.x).toBeLessThan(980); expect(at.y).toBeGreaterThan(20); expect(at.y).toBeLessThan(680);
    }
  });
  it("comes closer to what is under the pointer", () => {
    const p = { x: 200, y: 120 }, look = hold(p, 300, 500, { x: 0, y: 0, k: 1.7, yaw: 0.6, tilt: 0.7 }, 1000, 700, eye), at = new Lens(look, 1000, 700, eye).at(p.x, p.y);
    expect(at.x).toBeCloseTo(300, 0);
    expect(at.y).toBeCloseTo(500, 0);
  });
});
