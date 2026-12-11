import { describe, expect, it } from "vitest";
import { buildLine, hasThumbnail, isPending, readyPrefix, shouldPollBuild } from "./progressive";

describe("pending slides", () => {
  it("knows which indices are not saved yet", () => {
    expect(isPending(3, [3, 4, 5])).toBe(true);
    expect(isPending(2, [3, 4, 5])).toBe(false);
    expect(isPending(0, undefined)).toBe(false);
  });

  it("counts the saved prefix, since the lecture is taught in order", () => {
    expect(readyPrefix([3, 4, 5, 6, 7], 8)).toBe(3);
    expect(readyPrefix([], 8)).toBe(8);
    expect(readyPrefix([1], 4)).toBe(1); // slide 2 is saved, but slide 1 is not: only slide 0 is in order
    expect(readyPrefix(undefined, 0)).toBe(0);
  });
});

describe("build polling", () => {
  it("polls only while a build is running", () => {
    expect(shouldPollBuild({ building: { generation_id: "g", ready_slides: 3, total: 8, stage: "writing" } })).toBe(true);
    expect(shouldPollBuild({ building: null })).toBe(false);
    expect(shouldPollBuild(null)).toBe(false);
  });
});

describe("build status line", () => {
  it("reads the build in progress as ready out of total", () => {
    const line = buildLine({
      building: { generation_id: "g", ready_slides: 5, total: 12, stage: "writing" },
      pending_slides: [5, 6, 7, 8, 9, 10, 11],
      build_error: null,
    });
    expect(line).toEqual({ state: "building", text: "Building the rest of the lecture · 5 / 12 ready" });
  });

  it("shows a failed build's message, and nothing when every slide is there", () => {
    const failed = buildLine({
      building: null,
      pending_slides: [5, 6],
      build_error: "5 of 7 slides were built; open the lecture and use Redo slide for the rest.",
    });
    expect(failed).toEqual({ state: "failed", text: "5 of 7 slides were built; open the lecture and use Redo slide for the rest." });
    expect(buildLine({ building: null, pending_slides: [], build_error: null })).toEqual({ state: "none" });
  });

  it("says how many slides were never drawn when there is no message for them", () => {
    expect(buildLine({ building: null, pending_slides: [4], build_error: null })).toEqual({
      state: "unbuilt",
      text: "1 slide is not drawn · Redo slide draws it",
    });
    expect(buildLine({ building: null, pending_slides: [4, 5], build_error: null })).toEqual({
      state: "unbuilt",
      text: "2 slides are not drawn · Redo slide draws them",
    });
  });
});

describe("sidebar thumbnail", () => {
  it("is shown for a finished deck, and for a building one only once its last slide is saved", () => {
    expect(hasThumbnail({ total_slides: 8, last_slide_index: 6 })).toBe(true);
    expect(hasThumbnail({ total_slides: 0, last_slide_index: 0 })).toBe(false);
    expect(hasThumbnail({ total_slides: 12, last_slide_index: 1, building_total: 12, building_ready: 5 })).toBe(true);
    expect(hasThumbnail({ total_slides: 12, last_slide_index: 6, building_total: 12, building_ready: 5 })).toBe(false);
  });
});
