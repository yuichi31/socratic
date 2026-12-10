// Gapless playback of the tutor's streamed PCM, with speed control, gain-based
// ducking during VAD speech detection, blocked-autoplay detection, and instant
// stop for barge-in.
//
// Why GainNode ducking instead of ctx.suspend(): suspending AudioContext on
// VAD onSpeechStart could leave the tutor silent if noise/echo prevented a
// clean misfire/end event. Ramping GainNode smoothly keeps AudioContext running.

import { PlaybackClock } from "./playbackClock";
import { TimeStretcher } from "./timeStretch";
import { pcm16Base64ToFloat32 } from "./wav";

const DEFAULT_RATE = 1.2;
const MIN_RATE = 0.75;
const MAX_RATE = 2.0;

export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private clock = new PlaybackClock();
  private stretcher = new TimeStretcher();
  private sources = new Set<AudioBufferSourceNode>();
  private _turnId: string | null = null;
  private _rate = DEFAULT_RATE;
  private onBusyChange: ((busy: boolean) => void) | null = null;
  private onStateChange: ((blocked: boolean) => void) | null = null;

  /** Call from a user gesture (click) so the browser allows audio. */
  async unlock(): Promise<void> {
    const ctx = this.context();
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        /* ignore before first gesture */
      }
    }
    this.notifyBlocked();
  }

  get turnId(): string | null {
    return this._turnId;
  }

  get rate(): number {
    return this._rate;
  }

  set rate(next: number) {
    this._rate = Math.max(MIN_RATE, Math.min(MAX_RATE, next));
  }

  /** True when audio is queued while the browser's AudioContext awaits a gesture. */
  get blocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === "suspended" && this.sources.size > 0);
  }

  setOnBusyChange(cb: ((busy: boolean) => void) | null): void {
    this.onBusyChange = cb;
  }

  setOnStateChange(cb: ((blocked: boolean) => void) | null): void {
    this.onStateChange = cb;
  }

  private notifyBlocked(): void {
    this.onStateChange?.(this.blocked);
  }

  /** Queue one chunk of a turn's audio. A new turn id drops the old turn's audio. */
  enqueue(turnId: string, base64Pcm: string, sampleRate: number): void {
    if (turnId !== this._turnId) {
      this.stop();
      this._turnId = turnId;
    }
    const raw = pcm16Base64ToFloat32(base64Pcm);
    if (raw.length === 0) return;
    const { output, sourceSamples } = this.stretcher.process(raw, this._rate, sampleRate);
    this.schedulePcm(output, sourceSamples, sampleRate);
  }

  /** Flush any trailing audio held inside the time-stretcher at turn_end. */
  flush(turnId: string, sampleRate: number): void {
    if (turnId !== this._turnId) return;
    const { output, sourceSamples } = this.stretcher.flush();
    if (output.length > 0) this.schedulePcm(output, sourceSamples, sampleRate);
  }

  private schedulePcm(samples: Float32Array, sourceSamples: number, sampleRate: number): void {
    if (samples.length === 0) return;
    const ctx = this.context();
    if (ctx.state === "suspended") {
      void ctx.resume().then(() => this.notifyBlocked()).catch(() => undefined);
    }
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode(ctx));
    const sourceDuration = sourceSamples > 0 ? sourceSamples / sampleRate : buffer.duration;
    source.start(this.clock.schedule(ctx.currentTime, buffer.duration, sourceDuration));
    const wasBusy = this.sources.size > 0;
    this.sources.add(source);
    if (!wasBusy) this.onBusyChange?.(true);
    this.notifyBlocked();
    source.onended = () => {
      this.sources.delete(source);
      if (this.sources.size === 0) this.onBusyChange?.(false);
      this.notifyBlocked();
    };
  }

  /** Milliseconds of the current turn's 1x audio actually played. */
  playedMs(): number {
    return this.ctx ? this.clock.playedMs(this.ctx.currentTime) : 0;
  }

  /** True while queued audio remains. */
  get busy(): boolean {
    return this.sources.size > 0;
  }

  /** Softly duck playback when VAD hears possible speech (only while audio is playing). */
  duck(): void {
    if (!this.busy || !this.ctx || !this.gain) return;
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(0.2, now, 0.02);
  }

  /** Restore full volume and ensure context is active. */
  unduck(): void {
    if (this.ctx?.state === "suspended") {
      void this.ctx.resume().then(() => this.notifyBlocked()).catch(() => undefined);
    }
    if (!this.ctx || !this.gain) return;
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(1.0, now, 0.02);
  }

  async pause(): Promise<void> {
    this.duck();
  }

  async resume(): Promise<void> {
    this.unduck();
  }

  /**
   * Release an idle AudioContext without immediately recreating it so Windows
   * audio device transitions (e.g. Bluetooth HFP back to stereo A2DP after mic close)
   * bind lazily to the restored default sink when the next tutor audio chunk arrives.
   */
  async releaseIdleContext(): Promise<void> {
    if (this.busy || !this.ctx) return;
    const old = this.ctx;
    old.onstatechange = null;
    this.ctx = null;
    this.gain = null;
    this.clock.reset();
    this.notifyBlocked();
    try {
      await old.close();
    } catch {
      /* ignore close errors */
    }
  }

  /**
   * Handle browser audio device changes cleanly: release idle contexts so the next
   * turn binds fresh, or re-target an active context via setSinkId if supported.
   */
  async handleDeviceChange(): Promise<void> {
    if (!this.ctx) return;
    if (!this.busy) {
      await this.releaseIdleContext();
      return;
    }
    const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof ctx.setSinkId === "function") {
      try {
        await ctx.setSinkId("");
      } catch {
        /* ignore unsupported/transient sink switches */
      }
    }
  }

  /**
   * Rebind an idle AudioContext so Windows audio device switches (e.g. when
   * getUserMedia activates a headset mic) pick up the current default sink.
   */
  async refreshContext(): Promise<void> {
    if (this.busy || !this.ctx) return;
    await this.releaseIdleContext();
    await this.unlock();
  }

  /** Silence immediately and forget queued audio. Returns ms played. */
  stop(): number {
    const played = this.playedMs();
    const wasBusy = this.sources.size > 0;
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
    this.stretcher.reset();
    this._turnId = null;
    this.unduck();
    if (wasBusy) this.onBusyChange?.(false);
    this.notifyBlocked();
    return played;
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.ctx.onstatechange = () => this.notifyBlocked();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1.0;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private gainNode(ctx: AudioContext): GainNode {
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.gain.value = 1.0;
      this.gain.connect(ctx.destination);
    }
    return this.gain;
  }
}
