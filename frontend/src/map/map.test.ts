import { describe, expect, it } from "vitest";
import recorded from "../../demo/data/knowledge.json";
import type { Folder, KnowledgeMapData, SkillTreeData, TreeSkill } from "../api";
import { area, contours, inside } from "./contour";
import { BEAD, layOut, LINE, type Land } from "./land";
import { fit, hold, Lens } from "./view";

const map = recorded as unknown as KnowledgeMapData;
const wide = (text: string) => text.length * 7.5;
const skill = (id: string, level: number, needs: string[]): TreeSkill => ({
  id, name: `Skill ${id}`, gist: "", concepts: [], needs, missing: [], level, score: 0, tier: "new", because: null, via: null, ready: !needs.length, project_id: null, met: [], test: null,
});
const tree: SkillTreeData = {
  tree_id: "t", goal: "Get there", title: "Get there", next_id: "a", solid: 0, placed: false, unknown: 0,
  skills: [skill("a", 0, []), skill("b", 0, []), skill("c", 1, ["a", "b"]), skill("d", 1, ["b"]), skill("e", 2, ["c", "d"])],
};
const folders: Folder[] = [{ folder_id: "f", name: "Finance", color: 1, items: map.topics.slice(0, 2).map((t) => t.project_id) }];
const ground = (land: Land, id: string) => land.isles.find((i) => i.id === id)!.plates[0].rings;

describe("the outline of an island", () => {
  it("holds everything it was drawn around, and nothing far away", () => {
    const at = [{ x: 0, y: 0 }, { x: 80, y: 10 }, { x: 40, y: 70 }], rings = contours(at.map((p) => ({ ...p, rx: 60, ry: 60, w: 1 })));
    expect(at.every((p) => rings.some((r) => inside(p, r)))).toBe(true);
    expect(rings.some((r) => inside({ x: 400, y: 400 }, r))).toBe(false);
    expect(rings.every((r) => area(r) > 0)).toBe(true);
  });
});

describe("laying out the map", () => {
  const land = layOut(map, [tree], folders, wide);
  it("gives every idea a place, on its own island", () => {
    expect(new Set(land.beads.keys())).toEqual(new Set(map.concepts.map((c) => c.id)));
    for (const isle of land.isles) for (const id of isle.beads) {
      const b = land.beads.get(id)!;
      if (b.isles.length === 1) expect(ground(land, isle.id).some((r) => inside(b, r)), `${b.id} on ${isle.title}`).toBe(true);
    }
  });
  it("leaves room between ideas for what they are called", () => {
    const all = [...land.beads.values()];
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BEAD * 2 + LINE);
  });
  it("keeps islands apart", () => {
    for (const isle of land.isles) for (const other of land.isles) {
      if (isle !== other) expect(ground(land, isle.id).flat().some((p) => ground(land, other.id).some((r) => inside(p, r)))).toBe(false);
    }
  });
  it("puts a folder under what is in it, and under nothing else", () => {
    const shelf = land.shelves[0];
    for (const isle of land.isles) expect(shelf.rings.some((r) => inside(isle, r))).toBe(folders[0].items.includes(isle.id));
  });
  it("is the same map every time it is opened", () => {
    const again = layOut(map, [tree], folders, wide);
    expect([...again.beads.values()].map((b) => [b.x, b.y])).toEqual([...land.beads.values()].map((b) => [b.x, b.y]));
  });
  it("has a tree on it with every skill, the goal at the top", () => {
    const [grove] = land.groves;
    expect(grove.sprouts.map((s) => s.id).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(grove.sprouts.reduce((top, s) => (s.up > top.up ? s : top)).id).toBe("e");
  });
  it.each([1, 2, 3, 4, 5, 6])("holds up for any set of topics (%i)", (seed) => {
    let n = seed * 9973;
    const roll = (to: number) => (n = (n * 48271) % 2147483647) % to;
    const topics = Array.from({ length: 2 + roll(9) }, (_, t) => ({ project_id: `p${t}`, title: `Topic ${t}`, concepts: Array.from({ length: 1 + roll(9) }, (_, c) => `p${t}c${c}`) }));
    const concepts = topics.flatMap((t) => t.concepts.map((id) => ({ id, name: `Idea ${id}`, places: [{ project_id: t.project_id }], score: 0, attempts: 0, tier: (["new", "shaky", "growing", "solid"] as const)[roll(4)], mistakes: [] })));
    const any = { topics, concepts, links: Array.from({ length: 6 }, () => ({ a: concepts[roll(concepts.length)].id, b: concepts[roll(concepts.length)].id, kind: "like", why: "" })) } as unknown as KnowledgeMapData;
    const made = layOut(any, [tree], [], wide);
    for (const isle of made.isles) for (const id of isle.beads) expect(ground(made, isle.id).some((r) => inside(made.beads.get(id)!, r)), id).toBe(true);
  });
  it("copes with nothing at all", () => {
    expect(layOut({ topics: [], concepts: [], links: [] }, [], [], wide).isles).toEqual([]);
  });
});

describe("looking at it", () => {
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
