// The line under the slide while the lecture is still being drawn: the build's progress, a failed
// build's message (no spinner), slides that were never drawn, or the wait for the next slide.

import type { ProjectDetail } from "../api";
import { buildLine } from "../progressive";

export function BuildStatusLine({
  project,
  waitingSlide,
}: {
  project: ProjectDetail | null;
  /** The 0-based slide the student is waiting on, when a move to it was held for drawing. */
  waitingSlide: number | null;
}) {
  if (waitingSlide !== null) {
    return (
      <p className="build-status tiny muted" role="status" aria-live="polite">
        <span className="build-status-spinner" aria-hidden="true" />
        Slide {waitingSlide + 1} is still being drawn — continuing when it's ready
      </p>
    );
  }
  if (!project) return null;
  const line = buildLine(project);
  if (line.state === "none") return null;
  return (
    <p className="build-status tiny muted" role="status" aria-live="polite">
      {line.state === "building" && <span className="build-status-spinner" aria-hidden="true" />}
      {line.text}
    </p>
  );
}
