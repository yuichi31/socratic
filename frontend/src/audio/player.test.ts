import { afterEach, describe, expect, it, vi } from "vitest";
import { PcmPlayer } from "./player";

interface FakeContextOptions {
  withSetSinkId?: boolean;
}

function makeFakeAudioContext(opts: FakeContextOptions = {}) {
  const created: FakeAudioContext[] = [];

  class FakeAudioContext {
    state: AudioContextState = "running";
    currentTime = 0;
    destination = {};
    onstatechange: (() => void) | null = null;
    close = vi.fn(async () => {
      this.state = "closed";
    });
    resume = vi.fn(async () => {
      this.state = "running";
    });
    setSinkId = opts.withSetSinkId ? vi.fn(async () => undefined) : undefined;
    sources: Array<{ onended: (() => void) | null; stop: ReturnType<typeof vi.fn> }> = [];

    constructor() {
      created.push(this);
    }

    createGain() {
      return {
        gain: {
          value: 1,
          cancelScheduledValues: vi.fn(),
          setTargetAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
    }

    createBuffer(_channels: number, length: number, sampleRate: number) {
      return {
        duration: length / sampleRate,
        copyToChannel: vi.fn(),
      };
    }

    createBufferSource() {
      const source = {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
      this.sources.push(source);
      return source;
    }
  }

  return { FakeAudioContext, created };
}

const originalAudioContext = globalThis.AudioContext;

afterEach(() => {
  globalThis.AudioContext = originalAudioContext;
});

function makePcmBase64(sampleCount = 2400): string {
  const bytes = new Uint8Array(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    bytes[i * 2] = i & 0xff;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

describe("PcmPlayer device & context lifecycle", () => {
  it("closes idle AudioContext in releaseIdleContext without recreating it", async () => {
    const { FakeAudioContext, created } = makeFakeAudioContext();
    globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;

    const player = new PcmPlayer();
    await player.unlock();
    expect(created).toHaveLength(1);

    await player.releaseIdleContext();
    expect(created[0].close).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);

    // Subsequent audio turn creates a fresh AudioContext on demand.
    player.enqueue("turn-1", makePcmBase64(), 24000);
    player.flush("turn-1", 24000);
    expect(created).toHaveLength(2);
    player.stop();
  });

  it("does not close an active busy AudioContext during releaseIdleContext", async () => {
    const { FakeAudioContext, created } = makeFakeAudioContext({ withSetSinkId: true });
    globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;

    const player = new PcmPlayer();
    player.enqueue("turn-busy", makePcmBase64(), 24000);
    expect(player.busy).toBe(true);

    await player.releaseIdleContext();
    expect(created[0].close).not.toHaveBeenCalled();

    // When a device change happens while playing, setSinkId("") re-routes live output.
    await player.handleDeviceChange();
    expect(created[0].setSinkId).toHaveBeenCalledWith("");
    expect(created[0].close).not.toHaveBeenCalled();

    // Once all sources finish and player becomes idle, devicechange closes the context cleanly.
    for (const s of created[0].sources) s.onended?.();
    expect(player.busy).toBe(false);
    await player.handleDeviceChange();
    expect(created[0].close).toHaveBeenCalledTimes(1);
  });
});
