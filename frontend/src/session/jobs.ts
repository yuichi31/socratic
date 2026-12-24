// Background jobs as the student sees them: short status chips.

import type { JobStatus } from "../protocol";

export interface JobView {
  job_id: string;
  kind: string;
  status: JobStatus;
  summary?: string | null;
  error?: string | null;
  updatedAt: number;
}

const RUNNING: Record<string, string> = {
  draw_diagram: "Drawing a diagram…",
  fact_check_slide: "Checking the slide on the web…",
  scribe_notes: "Taking notes…",
  prepare_recap: "Writing your recap questions…",
  make_slide: "Making an extra slide…",
};

const DONE: Record<string, string> = {
  draw_diagram: "Diagram ready",
  fact_check_slide: "Fact-check added to Notes",
  scribe_notes: "Notes updated",
  prepare_recap: "Recap questions ready",
  make_slide: "Extra slide ready",
};

export function jobLabel(job: JobView): string {
  if (job.status === "dispatched") return RUNNING[job.kind] ?? `${job.kind}…`;
  if (job.status === "completed") return DONE[job.kind] ?? `${job.kind} done`;
  if (job.status === "cancelled") return `${job.kind.replace(/_/g, " ")} cancelled`;
  const what = job.kind === "draw_diagram" ? "Diagram dropped" : `${job.kind.replace(/_/g, " ")} failed`;
  return job.error ? `${what}: ${job.error}` : what;
}

/** Merge an update into the list: newest last, at most ``keep`` jobs. */
export function upsertJob(jobs: JobView[], update: Omit<JobView, "updatedAt">, now = Date.now(), keep = 8): JobView[] {
  const rest = jobs.filter((j) => j.job_id !== update.job_id);
  return [...rest, { ...update, updatedAt: now }].slice(-keep);
}

/** Chips worth showing: running jobs, plus finished ones for a few seconds. */
export function visibleJobs(jobs: JobView[], now = Date.now(), linger = 8000): JobView[] {
  return jobs.filter((j) => j.status === "dispatched" || now - j.updatedAt < (j.status === "failed" ? linger * 2 : linger));
}
