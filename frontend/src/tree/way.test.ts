import { expect, it } from "vitest";
import type { SkillTreeData, Tier, TreeSkill } from "../api";
import { wayTo } from "./SkillPanel";

const skill = (id: string, needs: string[], tier: Tier = "new"): TreeSkill => ({
  id, name: id, gist: "", concepts: [], needs, missing: [], level: 0, score: 0, tier, because: null, via: null, ready: false, project_id: null, met: [], test: null,
});

it("lists what is still missing on the way to a skill, in the order it can be learned", () => {
  const tree = { skills: [skill("ground", [], "solid"), skill("left", ["ground"]), skill("right", ["ground"], "growing"), skill("top", ["left", "right"]), skill("aside", ["ground"])] } as unknown as SkillTreeData;
  const way = wayTo(tree, "top").map((s) => s.id);
  expect(way.filter((id) => id !== "top")).toEqual(["left"]);
});
