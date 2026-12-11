// Pure helpers for "Redo this slide" in SlideViewer: how a finished redo changes the slide image's URL,
// and how a generation's status reads as the redo's progress. No DOM or network access, so they run under vitest.

import type { GenerationStatus } from "./api";

/** The student's note for a redo is capped the same way the API caps it. */
export const REDO_MAX_CHARS = 500;

/** How often a redo's generation is polled (the same cadence as the deck builder). */
export const REDO_POLL_MS = 1500;

/** The slide whose image was redrawn, and how many times this viewer has redrawn one. */
export interface RedoDone {
  index: number;
  version: number;
}

/**
 * The slide image URL, with a version query after a redo. The PNG is cached for an hour by the server, so
 * a redrawn slide needs a new URL or the browser keeps showing the old picture.
 */
export function withVersion(url: string, version: number): string {
  return version > 0 ? `${url}?v=${version}` : url;
}

export type RedoOutcome = "running" | "done" | "failed";

export function redoOutcome(status: Pick<GenerationStatus, "stage">): RedoOutcome {
  if (status.stage === "done") return "done";
  if (status.stage === "failed") return "failed";
  return "running";
}
