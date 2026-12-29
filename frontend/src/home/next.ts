// What to do now. Home answers that with one step, and at most one other: carrying on, the next skill towards a goal,
// or the review cards that are due. Pure; tested in next.test.ts.

import { plural } from "../study/text";
import type { Item } from "./Contents";

export interface Step { kind: "topic" | "skill" | "review"; title: string; why: string; /** On the button. */ act: string; /** As the other thing to do: "Or ...". */ or: string; item?: Item; skillId?: string }

const KNOWN = 80; // percent from which a topic that was read to the end is left alone
const CARDS_A_MINUTE = 4;

const finished = ({ topic: p }: Item) => p !== undefined && p.total_slides > 0 && p.last_slide_index >= p.total_slides - 1 && (p.mastery_score ?? 0) >= KNOWN && !p.open_misconceptions;

function onwards(x: Item): Step | null {
  if (x.topic) {
    if (finished(x)) return null;
    const p = x.topic, gap = p.open_misconceptions;
    return { kind: "topic", item: x, title: x.title, why: gap ? `${plural(gap, "thing")} to put right` : p.building_total ? "Its slides are being drawn" : `You were on slide ${p.last_slide_index + 1} of ${p.total_slides}`, act: "Carry on", or: `carry on with ${x.title}` };
  }
  const next = x.tree.skills.find((s) => s.id === x.tree.next_id);
  return next ? { kind: "skill", item: x, skillId: next.id, title: next.name, why: `Next in ${x.title}`, act: "Go on", or: `go on to ${next.name}` } : null;
}

/** `items`: the latest first. */
export function nextSteps(items: readonly Item[], due: number): Step[] {
  const review: Step[] = due > 0 ? [{ kind: "review", title: `${plural(due, "card")} to go over`, why: `Before they fade. ${plural(Math.max(1, Math.round(due / CARDS_A_MINUTE)), "minute")}.`, act: "Review", or: `go over ${plural(due, "card")}` }] : [];
  const ways = items.map(onwards).filter((s): s is Step => s !== null), first = ways[0];
  if (!first) return review;
  const other = review[0] ?? ways.find((s) => s.kind !== first.kind);
  return other ? [first, other] : [first];
}
