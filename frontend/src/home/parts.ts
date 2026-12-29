// What the room needs to know of everything that was started. Pure.

import type { Folder, ProjectSummary, SkillTreeData } from "../api";
import { topicTitle } from "../study/text";
import type { Part } from "../world/cast";
import { YOU } from "../world/cast";
import { known, type Item } from "./Contents";

/** A lecture that is being made has no id yet. */
export const NEW = "new";
const LEAST = 0.06; // something shows from the start
/** How much of its stone is off. */
export const shareOf = (percent: number) => LEAST + (1 - LEAST) * (percent / 100);

export function partsOf(projects: readonly ProjectSummary[], trees: readonly SkillTreeData[], folders: readonly Folder[]): Part[] {
  const color = new Map(folders.flatMap((f) => f.items.map((id) => [id, f.color] as const)));
  const items: Item[] = [...projects.map((p): Item => ({ id: p.project_id, title: topicTitle(p.title), touched: "", topic: p })), ...trees.map((t): Item => ({ id: t.tree_id, title: t.title, touched: "", tree: t }))];
  const parts = items.map((x): Part => ({ id: x.id, title: x.title, tree: x.tree !== undefined, share: shareOf(known(x)), open: x.topic?.open_misconceptions ?? 0, mended: x.topic?.mended_misconceptions ?? 0, color: color.get(x.id) ?? null }));
  const sum = (of: (p: Part) => number) => parts.reduce((all, p) => all + of(p), 0);
  return [{ id: YOU, title: "You", tree: false, share: yours(items.map(known)), open: 0, mended: sum((p) => p.mended), color: null }, ...parts];
}

const FACE = 0.13, LONG = 7; // the first look at you, before anything is known; topics known well until you are nearly free
/** How much of you is free: it grows with everything you know, quickly at first, and what you get wrong takes nothing away. */
export function yours(percents: readonly number[]): number {
  const whole = percents.reduce((all, p) => all + p / 100, 0);
  return percents.length ? FACE + (1 - FACE) * (1 - Math.exp(-whole / (LONG / 2.2))) : 0;
}
