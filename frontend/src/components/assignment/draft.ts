// Answer drafts and turning them into a submission. Pure apart from reading
// canvas PNGs; template parsing is unit-tested in draft.test.ts.

import type { ItemSubmission, PublicItem } from "../../api";
import { blobToBase64 } from "../../audio/wav";
import type { WhiteboardHandle } from "../WhiteboardCanvas";

export const BLANK = "___";

/** What the student has entered for one item so far. */
export interface Draft {
  text: string;
  blanks: Record<string, string>;
  audio?: Blob; // teach-back recording
  choice?: number; // mcq: chosen option index
}

export const emptyDraft = (): Draft => ({ text: "", blanks: {} });

/** Split a fill-in-the-blank template into text pieces around each ___. */
export function templateSegments(template: string): string[] {
  return template.split(BLANK);
}

export function isAnswered(item: PublicItem, draft: Draft | undefined, hasDrawing: boolean): boolean {
  if (item.kind === "short_answer") return Boolean(draft?.text.trim());
  if (item.kind === "fill_blank") return item.blank_ids.every((id) => draft?.blanks[id]?.trim());
  if (item.kind === "whiteboard") return hasDrawing;
  if (item.kind === "mcq") return draft?.choice !== undefined;
  return hasDrawing || Boolean(draft?.audio);
}

export async function buildSubmission(
  items: PublicItem[],
  drafts: Record<string, Draft>,
  canvases: Record<string, Pick<WhiteboardHandle, "exportPng"> | null>,
): Promise<Record<string, ItemSubmission>> {
  const out: Record<string, ItemSubmission> = {};
  for (const item of items) {
    const draft = drafts[item.id] ?? emptyDraft();
    const answer: ItemSubmission = {};
    if (item.kind === "short_answer") answer.text = draft.text;
    if (item.kind === "fill_blank") answer.blanks = draft.blanks;
    if (item.kind === "mcq" && draft.choice !== undefined) answer.choice = draft.choice;
    if (item.kind === "whiteboard" || item.kind === "teach_back") {
      const png = await canvases[item.id]?.exportPng();
      if (png) answer.png = await blobToBase64(png);
    }
    if (item.kind === "teach_back" && draft.audio) {
      answer.audio = await blobToBase64(draft.audio);
      answer.audio_mime = draft.audio.type.split(";")[0] || "audio/webm";
    }
    out[item.id] = answer;
  }
  return out;
}
