// Pure helpers for a lecture that is still being drawn: which slides are not saved yet, how far the
// lecture can be taught, and the status line's copy. No DOM or network access, so they run under vitest.

import type { ProjectDetail, ProjectSummary } from "./api";

/** The lecture opens once this many leading slides are saved (the backend's READY_SLIDES). */
export const LECTURE_READY_SLIDES = 3;

/** How often a building lecture's project is refreshed while its slides are still being drawn. */
export const BUILD_POLL_MS = 3000;

const NO_PENDING: readonly number[] = [];

export function isPending(index: number, pending: readonly number[] | undefined): boolean {
  return (pending ?? NO_PENDING).includes(index);
}

/** How many slides from the start are saved in order: the lecture can be taught up to here. */
export function readyPrefix(pending: readonly number[] | undefined, total: number): number {
  let n = 0;
  while (n < total && !isPending(n, pending)) n += 1;
  return n;
}

/**
 * Keep refreshing the project only while a build is running. A failed build also leaves slides pending,
 * but nothing changes after that, so polling would only repeat the same answer.
 */
export function shouldPollBuild(project: Pick<ProjectDetail, "building"> | null | undefined): boolean {
  return Boolean(project?.building);
}

export type BuildLine =
  | { state: "none" }
  | { state: "building"; text: string }
  | { state: "failed"; text: string }
  | { state: "unbuilt"; text: string };

/** The line under the slide: a build in progress, a build that failed, or slides that were never drawn. */
export function buildLine(project: Pick<ProjectDetail, "building" | "pending_slides" | "build_error">): BuildLine {
  const pending = project.pending_slides ?? [];
  if (project.building) {
    const { ready_slides: ready, total } = project.building;
    return { state: "building", text: `Building the rest of the lecture · ${ready} / ${total} ready` };
  }
  if (pending.length === 0) return { state: "none" };
  if (project.build_error) return { state: "failed", text: project.build_error };
  const count = pending.length;
  return {
    state: "unbuilt",
    text: `${count} slide${count === 1 ? " is" : "s are"} not drawn · Redo slide draws ${count === 1 ? "it" : "them"}`,
  };
}

/** The sidebar thumbnail shows the last slide the student was on, so it must already be drawn. */
export function hasThumbnail(project: Pick<ProjectSummary, "total_slides" | "last_slide_index" | "building_total" | "building_ready">): boolean {
  if (project.total_slides <= 0) return false;
  if (project.building_total == null) return true;
  return project.last_slide_index < (project.building_ready ?? 0);
}
