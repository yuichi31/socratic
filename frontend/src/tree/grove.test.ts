import { describe, expect, it } from "vitest";
import type { TreeSkill } from "../api";
import { grow } from "./grow";
import { behind, fitted, seen, stand, TILT } from "./grove";

const skill = (id: string, level: number, needs: string[] = []): TreeSkill => ({ id, name: id, gist: "", concepts: [], needs, level, tier: "new", score: 0, ready: level === 0 }) as unknown as TreeSkill;
const SKILLS = [skill("a", 0), skill("b", 0), skill("c", 0), skill("d", 1, ["a", "b"]), skill("e", 1, ["c"]), skill("f", 2, ["d", "a"]), skill("goal", 3, ["f", "e"])];
const grove = stand(SKILLS, grow(SKILLS, (t) => t.length * 8));

describe("a standing tree", () => {
  it("puts every skill on the terrace of its level, and the goal on the summit", () => {
    for (const s of SKILLS.slice(0, -1)) {
      const at = grove.spots.get(s.id)!, far = Math.hypot(at.x, at.y);
      expect(at.z).toBeCloseTo(grove.terraces[s.level].z + at.size * 0.96);
      expect(far).toBeLessThan(grove.terraces[s.level].radius);
      expect(far).toBeGreaterThan(grove.terraces[s.level + 1].radius);
    }
    const goal = grove.spots.get("goal")!;
    expect([goal.goal, goal.x, goal.y]).toEqual([true, 0, 0]);
    expect(goal.z).toBeGreaterThan(grove.terraces[3].z);
  });

  it("stands them on the side you come from", () => {
    for (const s of grove.spots.values()) expect(behind(s, { yaw: 0, tilt: TILT, k: 1, z: 0, x: 0 })).toBe(0);
  });

  it("keeps the stones of a level apart", () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => grove.spots.get(id)!);
    for (const [p, q] of [[a, b], [b, c], [a, c]]) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(p.size * 1.5);
  });

  it("turns a level to where its skills are near what they need", () => {
    const e = grove.spots.get("e")!, c = grove.spots.get("c")!, a = grove.spots.get("a")!;
    const off = (p: typeof e, q: typeof e) => Math.abs(Math.atan2(Math.sin(p.angle - q.angle), Math.cos(p.angle - q.angle)));
    expect(off(e, c)).toBeLessThan(off(e, a));
  });

  it("lays a trail from every skill up the steps to what builds on it", () => {
    expect(grove.limbs.map((l) => `${l.from} ${l.to}`).sort()).toEqual(["a d", "a f", "b d", "c e", "d f", "e goal", "f goal"]);
    for (const l of grove.limbs) {
      const [from, to] = [grove.spots.get(l.from!)!, grove.spots.get(l.to)!], points = l.trail.flatMap((s) => s.path);
      expect(l.trail.filter((s) => s.wall)).toHaveLength(to.row - from.row);
      expect(points[0].x).toBeCloseTo(from.x);
      expect(points[0].z).toBe(grove.terraces[from.row].z);
      expect(points[points.length - 1].z).toBe(grove.terraces[to.row].z);
      for (const [i, p] of points.entries()) if (i) expect(p.z).toBeGreaterThanOrEqual(points[i - 1].z);
    }
  });

  it("shows all of it, from every side", () => {
    for (const [w, h] of [[1030, 810], [390, 420]]) for (const yaw of [0, 1, 2.5, 4]) {
      const view = { ...fitted(grove, w, h), yaw, tilt: TILT };
      for (const s of grove.spots.values()) {
        const at = seen(s, view, w, h);
        expect(at.x).toBeGreaterThan(0);
        expect(at.x).toBeLessThan(w);
        expect(at.y - s.size * 0.66 * at.s).toBeGreaterThan(0);
        expect(at.y + s.size * at.s).toBeLessThan(h);
      }
    }
  });

  it("brings what stands in front nearer than what stands behind", () => {
    const view = { ...fitted(grove, 1000, 800), yaw: 0, tilt: TILT }, front = seen({ x: 0, y: 200, z: 0 }, view, 1000, 800), back = seen({ x: 0, y: -200, z: 0 }, view, 1000, 800);
    expect(front.far).toBeLessThan(back.far);
    expect(front.s).toBeGreaterThan(back.s);
    expect(front.y).toBeGreaterThan(back.y); // seen from a little above
  });
});
