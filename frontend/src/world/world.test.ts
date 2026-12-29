import { describe, expect, it } from "vitest";
import { partsOf, yours } from "../home/parts";
import type { ProjectSummary, SkillTreeData } from "../api";
import { breakUp, PER_CORNER, type Block } from "./block";
import { hew } from "./boulder";
import { Carving, ROWS } from "./carving";
import { seams, YOU } from "./cast";
import { family, FAMILY_COUNT, formOf, solid } from "./forms";
import { dot, through, type V3 } from "./gl";
import { inverse, Room } from "./room";
import { Mason, PER_CORNER_BUILT, STONE } from "./mason";
import { overlook, scaleOf } from "./overlook";
import { shapeFor, SOLIDS } from "./shapes";
import { reachOf, skin } from "./surface";
import { work } from "./works";
import { fitted, seen, stand, EYE } from "../tree/grove";

const NAMES = ["How self-attention works", "Why bond prices fall when rates rise", "Bayes"];
const made = NAMES.map((title) => { const d = formOf(shapeFor({ id: "", title, tree: false }, { shapes: "forms", own: {} }), title), mesh = skin(d, 38), reach = reachOf(d, 48, 36); return { title, mesh, reach, block: hew(mesh.at, reach, title, 30) }; });
const cornersOf = (b: Block, piece: number): V3[] => { const out: V3[] = []; for (let c = 0; c < b.corners.length; c += PER_CORNER) if (b.corners[c + 6] === piece) out.push([b.corners[c], b.corners[c + 1], b.corners[c + 2]]); return out; };

describe("the forms", () => {
  it("gives a topic the same one every time, whatever its case", () => {
    const [a, b] = [formOf("knot", "Bayes"), formOf("knot", " bayes ")];
    for (const p of [[0, 0, 0], [0.3, 0.2, -0.1], [0.5, -0.8, 0.4]]) expect(a(p[0], p[1], p[2])).toBe(b(p[0], p[1], p[2]));
  });
  it("fits all of them into the block, whole", () => {
    for (const d of [...Array.from({ length: FAMILY_COUNT }, (_, i) => family(i)), ...Array.from({ length: SOLIDS.length }, (_, i) => solid(i))]) {
      const m = skin(d, 30);
      expect(m.faces.length).toBeGreaterThan(600);
      for (let c = 0; c < m.at.length; c += 3) { expect(Math.hypot(m.at[c], m.at[c + 2])).toBeLessThan(0.75); expect(Math.abs(m.at[c + 1])).toBeLessThan(1.02); }
      expect([...m.normal, ...m.open, ...m.thick].every(Number.isFinite)).toBe(true);
    }
  });
  it("closes every skin: each edge has a face on both sides", () => {
    for (let i = 0; i < FAMILY_COUNT; i++) {
      const m = skin(family(i), 38), edges = new Map<string, number>();
      for (let f = 0; f < m.faces.length; f += 3) for (let k = 0; k < 3; k++) { const a = m.faces[f + k], b = m.faces[f + ((k + 1) % 3)], key = a < b ? `${a} ${b}` : `${b} ${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
      expect(`${i}: ${[...edges.values()].filter((n) => n % 2).length}`).toBe(`${i}: 0`);
    }
  });
});

describe("the stone round a sculpture", () => {
  it("hides all of it until something is known", () => {
    for (const { mesh, block } of made) { // no corner of it sticks out of a face of the rock
      for (let p = 0; p < block.pieces.length; p++) {
        const face = cornersOf(block, p)[0], { away } = block.pieces[p];
        for (let c = 0; c < mesh.at.length; c += 60) expect(dot(away, [mesh.at[c], mesh.at[c + 1], mesh.at[c + 2]]) - dot(away, face)).toBeLessThan(0.001);
      }
    }
  });
  it("comes off from the top down, and leaves something to stand on", () => {
    for (const { block } of made) {
      const n = block.pieces.length, mean = (ps: Block["pieces"]) => ps.reduce((s, p) => s + p.middle[1], 0) / ps.length;
      expect(n).toBeGreaterThan(20);
      expect(block.stay).toBeGreaterThan(0);
      expect(mean(block.pieces.slice(0, n >> 2))).toBeGreaterThan(mean(block.pieces.slice(-(n >> 2))) + 0.4);
      expect(Math.max(...block.when)).toBeLessThan(1);
    }
  });
  it("breaks the big block into pieces that lie round what is in it", () => {
    const { reach } = made[0], block = breakUp(reach, { seed: "you", pieces: 60, first: [0.1, 0.6], wide: 0.66, top: 1, stay: 0.12, rough: 0.05 });
    expect(block.pieces.length).toBeGreaterThan(40);
    expect(Math.max(...block.faces)).toBeLessThan(block.corners.length / PER_CORNER);
    expect(block.corners.every(Number.isFinite)).toBe(true);
  });
  it("is the same wherever it is worked out", () => {
    const a = work({ what: "topic", shape: "flame", title: "Bayes", small: true }), b = work({ what: "topic", shape: "flame", title: "Bayes", small: true });
    expect(a.block.corners).toEqual(b.block.corners);
  });
});

describe("getting something right", () => {
  const { block } = made[0], most = block.pieces.length - block.stay, there = (c: Carving) => block.pieces.filter((_, i) => c.data[i * 4 + 3] > 0).length;
  it("shows as much as is known", () => {
    const c = new Carving(block);
    c.set(0.5);
    expect(there(c)).toBe(block.pieces.length - Math.round(most / 2));
    c.set(1);
    expect(there(c)).toBe(block.stay);
  });
  it("breaks pieces off, lets them fall to the floor, and clears them away", () => {
    const c = new Carving(block);
    c.set(0.3);
    const before = there(c);
    expect(c.strike(0.3, 3)).toHaveLength(3);
    for (let i = 0; i < 40; i++) c.step(1 / 60);
    const first = Math.round(0.3 * most);
    expect(c.data[first * 4 + 1]).toBeLessThan(0.6); // on its way down
    for (let i = 0; i < 60 * 12; i++) c.step(1 / 60);
    expect(there(c)).toBe(before - 3);
    expect(c.step(1 / 60)).toBe(false); // and then all is quiet
  });
  it("keeps what came off along the way when the count comes in", () => {
    const c = new Carving(block);
    c.set(0.3);
    c.strike(0, 3);
    expect(c.strike(0.32)).toEqual([]);
  });
  it("lights the cracks of what comes next, and only those", () => {
    const c = new Carving(block);
    c.set(0.2);
    c.promise(0.5);
    for (let i = 0; i < 90; i++) c.step(1 / 60);
    const n = block.pieces.length, glow = block.pieces.map((_, i) => c.data[((ROWS - 1) * n + i) * 4]), first = Math.round(0.2 * most);
    expect(glow[first]).toBeGreaterThan(0.5);
    expect(glow[n - 1]).toBe(0);
    c.promise(1);
    c.step(9); // without motion it is there at once
    expect(c.data[((ROWS - 1) * n + first + 15) * 4]).toBeGreaterThan(0.5);
  });
  it("marks a mistake put right in gold, and an open one dark", () => {
    const of = (open: number, mended: number) => seams({ id: "a", title: "Bayes", tree: false, share: 0.5, color: null, open, mended }, "knot").map((s) => s.gold);
    expect(of(0, 0)).toEqual([]);
    expect(of(1, 2)).toEqual([true, true, false]);
    expect(of(3, 9)).toEqual([true, true, true, false]); // room for the open one stays
  });
});

describe("who stands in the room", () => {
  const topic = (id: string, mastery: number, mended = 0) => ({ project_id: id, title: id, mastery_score: mastery, mended_misconceptions: mended, total_slides: 1, last_slide_index: 0 }) as unknown as ProjectSummary;
  it("frees you as you learn, never all at once and never back", () => {
    expect(yours([])).toBe(0);
    expect(yours([0])).toBeGreaterThan(0);
    expect(yours([50, 50])).toBeGreaterThan(yours([50]));
    expect(yours(Array(40).fill(100))).toBeLessThanOrEqual(1);
  });
  it("is you and everything that was started, in the marble of its folder", () => {
    const tree = { tree_id: "t", title: "T", skills: [{ id: "a", tier: "solid" }, { id: "b", tier: "new" }] } as unknown as SkillTreeData;
    const parts = partsOf([topic("a", 40, 2), topic("b", 0)], [tree], [{ folder_id: "f", name: "F", color: 3, items: ["b", "t"] } as never]);
    expect(parts.map((p) => [p.id, p.color, p.tree])).toEqual([[YOU, null, false], ["a", null, false], ["b", 3, false], ["t", 3, true]]);
    expect(parts[0].mended).toBe(2);
    expect(parts[1].share).toBeGreaterThan(parts[2].share);
  });
});

describe("places", () => {
  it("puts a sculpture where its name goes: the camera sees what the flat sums say", () => {
    const skill = (id: string, level: number, needs: string[]) => ({ id, name: id, gist: "", concepts: [], needs, level, tier: "new", score: 0, ready: true }) as never;
    const g = stand([skill("a", 0, []), skill("b", 1, ["a"]), skill("c", 2, ["b"])], { buds: new Map(), branches: [] } as never), page = { w: 1440, h: 860 }, box = { left: 8, top: 48, width: 1030, height: 760 };
    for (const yaw of [0, 0.8, 3]) for (const tilt of [0.2, 0.44, 1.1]) {
      const v = { ...fitted(g, box.width, box.height, tilt), yaw, tilt }, camera = overlook({ box, k: v.k, eye: EYE, up: tilt, z: v.z }, page), view = Room.view(camera, page.w / page.h), S = scaleOf(EYE);
      for (const s of g.spots.values()) {
        const flat = seen(s, v, box.width, box.height), [x, y] = through(view, [(s.x * Math.cos(yaw) - s.y * Math.sin(yaw)) * S, s.z * S, (s.x * Math.sin(yaw) + s.y * Math.cos(yaw)) * S]);
        expect(((x + 1) / 2) * page.w).toBeCloseTo(box.left + flat.x, 1);
        expect(((1 - y) / 2) * page.h).toBeCloseTo(box.top + flat.y, 1);
      }
      const back = through(inverse(view), through(view, [0.4, 0.3, -0.2]));
      back.forEach((n, i) => expect(n).toBeCloseTo([0.4, 0.3, -0.2][i], 2));
    }
  });
  it("builds whole slabs, lines and blocks", () => {
    const m = new Mason(), white: V3 = [1, 1, 1], black: V3 = [0, 0, 0];
    m.slab([1, 2], 1.5, 0, 0.4, white, black, 0, 0.8);
    m.line([[0, 0, 0], [1, 0, 0], [1, 0, 1]], 0.1, white, STONE);
    m.cube([0, 1, 0], 0.2, 0.3, 0.5, white, black);
    const { corners, faces } = m.done(), n = corners.length / PER_CORNER_BUILT;
    expect(corners.every(Number.isFinite)).toBe(true);
    expect(Math.max(...faces)).toBeLessThan(n);
    for (let i = 0; i < n; i++) expect(Math.hypot(corners[i * PER_CORNER_BUILT + 3], corners[i * PER_CORNER_BUILT + 4], corners[i * PER_CORNER_BUILT + 5])).toBeCloseTo(1, 5);
  });
});
