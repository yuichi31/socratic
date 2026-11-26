// Gapless playback of the tutor's streamed PCM, with instant stop for barge-in.
//
// One AudioContext; each incoming chunk becomes an AudioBufferSourceNode
// scheduled right after the previous one. `pause()` suspends the context
// (instant, reversible: used the moment the VAD hears speech); `stop()`
// discards everything (used once the speech is confirmed real).

import { PlaybackClock } from "./playbackClock";
import { pcm16Base64ToFloat32 } from "./wav";

export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private clock = new PlaybackClock();
  private sources = new Set<AudioBufferSourceNode>();
  private _turnId: string | null = null;

  /** Call from a user gesture (click) so the browser allows audio. */
  async unlock(): Promise<void> {
    const ctx = this.context();
    if (ctx.state === "suspended") await ctx.resume();
  }

  get turnId(): string | null {
    return this._turnId;
  }

  /** Queue one chunk of a turn's audio. A new turn id drops the old turn's audio. */
  enqueue(turnId: string, base64Pcm: string, sampleRate: number): void {
    if (turnId !== this._turnId) {
      this.stop();
      this._turnId = turnId;
    }
    const ctx = this.context();
    const samples = pcm16Base64ToFloat32(base64Pcm);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(this.clock.schedule(ctx.currentTime, buffer.duration));
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
  }

  /** Milliseconds of the current turn's audio actually played. */
  playedMs(): number {
    return this.ctx ? this.clock.playedMs(this.ctx.currentTime) : 0;
  }

  /** True while queued audio remains (also true while paused mid-sentence). */
  get busy(): boolean {
    return this.sources.size > 0;
  }

  async pause(): Promise<void> {
    if (this.ctx?.state === "running") await this.ctx.suspend();
  }

  async resume(): Promise<void> {
    if (this.ctx?.state === "suspended") await this.ctx.resume();
  }

  /** Silence immediately and forget queued audio. Returns ms played. */
  stop(): number {
    const played = this.playedMs();
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
    this.clock.reset();
    this._turnId = null;
    void this.resume(); // a paused context must run again for the next turn
    return played;
  }

  private context(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
    return this.ctx;
  }
}
