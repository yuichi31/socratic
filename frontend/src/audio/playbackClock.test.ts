import { describe, expect, it } from "vitest";
import { PlaybackClock } from "./playbackClock";

describe("PlaybackClock", () => {
  it("schedules chunks back to back", () => {
    const c = new PlaybackClock();
    expect(c.schedule(10, 1)).toBe(10);
    expect(c.schedule(10.2, 0.5)).toBe(11); // queued behind the first
    expect(c.endTime).toBe(11.5);
  });

  it("counts only audio actually played, not gaps", () => {
    const c = new PlaybackClock();
    c.schedule(0, 1); // 0..1
    c.schedule(3, 1); // arrived late: gap 1..3, plays 3..4
    expect(c.playedMs(0.5)).toBe(500);
    expect(c.playedMs(2)).toBe(1000); // in the gap
    expect(c.playedMs(3.25)).toBe(1250);
    expect(c.playedMs(10)).toBe(2000);
    expect(c.isPlaying(3.5)).toBe(true);
    expect(c.isPlaying(4.5)).toBe(false);
  });

  it("resets", () => {
    const c = new PlaybackClock();
    c.schedule(0, 2);
    c.reset();
    expect(c.playedMs(5)).toBe(0);
    expect(c.endTime).toBe(0);
  });

  it("scales playedMs to original sourceDuration when speed differs from 1x", () => {
    const c = new PlaybackClock();
    c.schedule(0, 1.0, 1.5); // 1.5s of 1x audio playing in 1.0s wall-clock
    expect(c.playedMs(0.5)).toBe(750);
    expect(c.playedMs(1.0)).toBe(1500);
  });
});
