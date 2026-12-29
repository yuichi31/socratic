import { describe, expect, it } from "vitest";
import type { ProjectSummary, SkillTreeData } from "../api";
import type { Item } from "./Contents";
import { nextSteps } from "./next";

const topic = (title: string, more: Partial<ProjectSummary> = {}): Item => ({ id: title, title, touched: "", topic: { project_id: title, title, total_slides: 8, last_slide_index: 3, mastery_score: 40, ...more } });
const tree = { id: "t", title: "Train a small GPT", touched: "", tree: { tree_id: "t", title: "Train a small GPT", next_id: "b", skills: [{ id: "a", name: "Slopes" }, { id: "b", name: "Backpropagation" }] } as unknown as SkillTreeData } as Item;
const DONE = { last_slide_index: 7, mastery_score: 90 };

describe("what to do now", () => {
  it("is to carry on where you were, with the cards as the other thing to do", () => {
    const [first, other, ...rest] = nextSteps([topic("Bonds"), tree, topic("Bayes")], 4);
    expect([first.act, first.title, first.why]).toEqual(["Carry on", "Bonds", "You were on slide 4 of 8"]);
    expect(other.or).toBe("go over 4 cards");
    expect(rest).toEqual([]);
  });

  it("leaves a topic alone that is read and known, and goes on to the next skill", () => {
    const [first] = nextSteps([topic("Bayes", DONE), tree], 0);
    expect([first.title, first.why, first.skillId]).toEqual(["Backpropagation", "Next in Train a small GPT", "b"]);
  });

  it("comes back to a topic with something to put right, even at its end", () => {
    expect(nextSteps([topic("Bonds", { ...DONE, open_misconceptions: 1 })], 0)[0].why).toBe("1 thing to put right");
  });

  it("is the cards when nothing else is open, and nothing when there is nothing", () => {
    expect(nextSteps([topic("Bayes", DONE)], 9)[0].act).toBe("Review");
    expect(nextSteps([topic("Bayes", DONE)], 9)[0].why).toBe("Before they fade. 2 minutes.");
    expect(nextSteps([], 0)).toEqual([]);
  });
});
