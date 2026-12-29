import { describe, expect, it } from "vitest";
import type { TreeSkill } from "../api";
import { grow } from "./grow";
import { fitted, LEVEL, seen, stand } from "./grove";

const skill = (id: string, level: number, needs: string[] = []): TreeSkill => ({ id, name: id, gist: "", concepts: [], needs, level, tier: "new", score: 0, ready: level === 0 }) as unknown as TreeSkill;
const SKILLS = [skill("a", 0), skill("b", 0), skill("c", 0), skill("d", 1, ["a", "b"]), skill("e", 1, ["c"]), skill("f", 2, ["d", "a"]), skill("goal", 3, ["f", "e"])];
const grove = stand(SKILLS, grow(SKILLS, (t) => t.length * 8));

describe("a standing tree", () => {
  it("puts every skill on its level, and the goal on top in the middle", () => {
    for (const s of SKILLS.slice(0, -1)) expect(grove.spots.get(s.id)!.z).toBe(s.level * LEVEL);
    const goal = grove.spots.get("goal")!;
    expect(goal.goal).toBe(true);
    expect(Math.hypot(goal.x, goal.y)).toBe(0);
    expect(goal.z).toBeGreaterThan(3 * LEVEL);
  });

  it("keeps the stones of a level apart", () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => grove.spots.get(id)!);
    for (const [p, q] of [[a, b], [b, c], [a, c]]) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(p.size * 2);
  });

  it("turns a level to where its skills are near what they need", () => {
    const e = grove.spots.get("e")!, c = grove.spots.get("c")!, a = grove.spots.get("a")!;
    const off = (p: typeof e, q: typeof e) => Math.abs(Math.atan2(Math.sin(p.angle - q.angle), Math.cos(p.angle - q.angle)));
    expect(off(e, c)).toBeLessThan(off(e, a));
  });

  it("joins every skill to what it needs, from the top of one stone to the foot of the next", () => {
    expect(grove.limbs.map((l) => `${l.from} ${l.to}`).sort()).toEqual(["a d", "a f", "b d", "c e", "d f", "e goal", "f goal"]);
    for (const l of grove.limbs) {
      expect(l.path[0].z).toBeGreaterThan(grove.spots.get(l.from!)!.z);
      expect(l.path[l.path.length - 1].z).toBeLessThan(grove.spots.get(l.to)!.z);
    }
  });

  it("shows all of it, from every side", () => {
    for (const [w, h] of [[1030, 810], [390, 420]]) for (const yaw of [0, 1, 2.5, 4]) {
      const view = { ...fitted(grove, w, h), yaw, tilt: 0.24 };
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
    const view = { ...fitted(grove, 1000, 800), yaw: 0, tilt: 0.24 }, front = seen({ x: 0, y: 200, z: 0 }, view, 1000, 800), back = seen({ x: 0, y: -200, z: 0 }, view, 1000, 800);
    expect(front.far).toBeLessThan(back.far);
    expect(front.s).toBeGreaterThan(back.s);
    expect(front.y).toBeGreaterThan(back.y); // seen from a little above
  });
});
