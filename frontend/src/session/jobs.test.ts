import { describe, expect, it } from "vitest";
import { jobLabel, upsertJob, visibleJobs, type JobView } from "./jobs";

const job = (status: JobView["status"], extra: Partial<JobView> = {}): JobView => ({
  job_id: "job_1", kind: "draw_diagram", status, updatedAt: 0, ...extra,
});

describe("jobs", () => {
  it("labels each stage", () => {
    expect(jobLabel(job("dispatched"))).toBe("Drawing a diagram…");
    expect(jobLabel(job("failed", { error: "dropped after 2 attempts" }))).toBe("Diagram dropped: dropped after 2 attempts");
    expect(jobLabel(job("completed", { kind: "scribe_notes" }))).toBe("Notes updated");
  });

  it("replaces a job's earlier status and keeps the newest few", () => {
    let jobs: JobView[] = [];
    jobs = upsertJob(jobs, { job_id: "job_1", kind: "draw_diagram", status: "dispatched" }, 1);
    jobs = upsertJob(jobs, { job_id: "job_1", kind: "draw_diagram", status: "completed" }, 2);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("completed");
  });

  it("hides finished jobs after a while but keeps running ones", () => {
    const jobs = [job("dispatched", { job_id: "a" }), job("completed", { job_id: "b", updatedAt: 0 })];
    expect(visibleJobs(jobs, 1000).map((j) => j.job_id)).toEqual(["a", "b"]);
    expect(visibleJobs(jobs, 60_000).map((j) => j.job_id)).toEqual(["a"]);
  });
});
