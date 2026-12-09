// How much of a turn's audio has actually been played?
//
// Audio chunks are scheduled back to back on the AudioContext clock. When a
// chunk arrives late, it starts after a gap of silence. The server needs
// "milliseconds of audio played" (not wall time) to work out which words the
// student heard before interrupting, so we sum each segment's elapsed share
// instead of measuring from the first start time. Pure; tested in
// playbackClock.test.ts.

export interface Segment {
  start: number; // AudioContext time, seconds
  duration: number; // playback duration on AudioContext clock, seconds
  sourceDuration: number; // original 1x audio duration represented by this segment, seconds
}

export class PlaybackClock {
  private segments: Segment[] = [];

  /** When the next chunk can start without overlapping (seconds). */
  get endTime(): number {
    const last = this.segments[this.segments.length - 1];
    return last ? last.start + last.duration : 0;
  }

  /** Schedule a segment at the earliest of `now` and the end of the queue. */
  schedule(now: number, duration: number, sourceDuration: number = duration): number {
    const start = Math.max(now, this.endTime);
    this.segments.push({ start, duration, sourceDuration });
    return start;
  }

  playedMs(now: number): number {
    let played = 0;
    for (const s of this.segments) {
      if (s.duration <= 0) continue;
      const elapsed = Math.min(Math.max(now - s.start, 0), s.duration);
      played += (elapsed / s.duration) * s.sourceDuration;
    }
    return played * 1000;
  }

  isPlaying(now: number): boolean {
    return now < this.endTime;
  }

  reset(): void {
    this.segments = [];
  }
}
