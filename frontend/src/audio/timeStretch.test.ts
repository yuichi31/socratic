import { describe, expect, it } from "vitest";
import { TimeStretcher } from "./timeStretch";

function sineWave(freqHz: number, sampleRate: number, seconds: number, amplitude = 0.8): Float32Array {
  const len = Math.round(sampleRate * seconds);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function estimateFreqHz(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.1);
  const end = Math.floor(samples.length * 0.9);
  let crossings = 0;
  for (let i = start + 1; i < end; i++) {
    if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
  }
  const durationSec = (end - start) / sampleRate;
  return crossings / durationSec;
}

describe("TimeStretcher", () => {
  const sampleRate = 24000;

  it("passes through 1.0x input unchanged", () => {
    const stretcher = new TimeStretcher();
    const input = sineWave(220, sampleRate, 0.25);
    const { output, sourceSamples } = stretcher.process(input, 1.0, sampleRate);
    expect(output).toBe(input);
    expect(sourceSamples).toBe(input.length);
  });

  it("compresses duration at 1.5x while preserving pitch", () => {
    const stretcher = new TimeStretcher();
    const input = sineWave(220, sampleRate, 1.0);
    const a = stretcher.process(input, 1.5, sampleRate);
    const b = stretcher.flush();

    const out = new Float32Array(a.output.length + b.output.length);
    out.set(a.output, 0);
    out.set(b.output, a.output.length);

    // 1.0s at 1.5x should produce ~0.667s (16,000 samples)
    expect(out.length).toBeGreaterThan(14800);
    expect(out.length).toBeLessThan(17200);

    // Every sample should be finite and bounded
    for (let i = 0; i < out.length; i++) {
      expect(Number.isFinite(out[i])).toBe(true);
      expect(Math.abs(out[i])).toBeLessThanOrEqual(1.1);
    }

    // Fundamental frequency must stay near 220 Hz (not 330 Hz)
    const hz = estimateFreqHz(out, sampleRate);
    expect(hz).toBeGreaterThan(220 * 0.9);
    expect(hz).toBeLessThan(220 * 1.1);
  });

  it("streams across multiple chunks and resets cleanly", () => {
    const stretcher = new TimeStretcher();
    const input = sineWave(220, sampleRate, 1.0);
    const parts: Float32Array[] = [];
    let totalSource = 0;
    for (let offset = 0; offset < input.length; offset += 1200) {
      const slice = input.subarray(offset, offset + 1200);
      const res = stretcher.process(slice, 1.5, sampleRate);
      if (res.output.length) parts.push(res.output);
      totalSource += res.sourceSamples;
    }
    const tail = stretcher.flush();
    if (tail.output.length) parts.push(tail.output);
    totalSource += tail.sourceSamples;

    const totalOut = parts.reduce((sum, p) => sum + p.length, 0);
    expect(totalOut).toBeGreaterThan(14800);
    expect(totalOut).toBeLessThan(17200);
    expect(totalSource).toBeGreaterThan(22500);
    expect(totalSource).toBeLessThan(25500);

    // After flush()/reset(), passing 1.0x input returns passthrough directly.
    const next = sineWave(220, sampleRate, 0.1);
    const clean = stretcher.process(next, 1.0, sampleRate);
    expect(clean.output).toBe(next);
  });
});
