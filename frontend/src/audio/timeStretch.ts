// Pitch-preserving audio time-stretching (WSOLA: Waveform Similarity Overlap-Add)
// for streamed mono Float32Array PCM. Keeps pitch intact while speeding up or
// slowing down playback. Pure; tested in timeStretch.test.ts.

export interface StretchChunk {
  output: Float32Array;
  sourceSamples: number;
}

export class TimeStretcher {
  private buf = new Float32Array(0);
  private ref = new Float32Array(0);
  private outTail = new Float32Array(0);
  private win = new Float32Array(0);
  private half = 0;
  private frameLen = 0;
  private searchRadius = 0;
  private sampleRate = 0;
  private initialized = false;
  private inPos = 0;
  private lastRate = 1;

  private configure(sampleRate: number): void {
    if (this.sampleRate === sampleRate && this.half > 0) return;
    // If sampleRate changes unexpectedly mid-stream, reset framing cleanly.
    this.reset();
    this.sampleRate = sampleRate;
    const half = Math.max(64, Math.round(sampleRate * 0.012));
    const frameLen = half * 2;
    const searchRadius = Math.max(32, Math.round(sampleRate * 0.008));
    const win = new Float32Array(frameLen);
    for (let i = 0; i < frameLen; i++) {
      // Periodic Hann window: w[i] + w[i + half] === 1 (exact COLA).
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / frameLen));
    }
    this.half = half;
    this.frameLen = frameLen;
    this.searchRadius = searchRadius;
    this.win = win;
    this.outTail = new Float32Array(half);
    this.ref = new Float32Array(half);
  }

  private append(input: Float32Array): void {
    if (input.length === 0) return;
    if (this.buf.length === 0) {
      this.buf = new Float32Array(input);
      return;
    }
    const next = new Float32Array(this.buf.length + input.length);
    next.set(this.buf, 0);
    next.set(input, this.buf.length);
    this.buf = next;
  }

  private bestOffset(center: number): number {
    const { buf, ref, half, frameLen, searchRadius } = this;
    const minPos = Math.max(0, center - searchRadius);
    const maxPos = Math.min(buf.length - frameLen, center + searchRadius);
    const clampedCenter = Math.max(minPos, Math.min(maxPos, center));

    const scoreAt = (pos: number): number => {
      let dot = 0;
      let energy = 0;
      for (let i = 0; i < half; i += 2) {
        const s = buf[pos + i];
        dot += ref[i] * s;
        energy += s * s;
      }
      return dot / (Math.sqrt(energy) + 1e-8);
    };

    // Evaluate center first so silence / exact ties stay centered.
    let best = clampedCenter;
    let bestScore = scoreAt(clampedCenter);
    for (let pos = minPos; pos <= maxPos; pos += 2) {
      if (pos === clampedCenter) continue;
      const score = scoreAt(pos);
      if (score > bestScore) {
        bestScore = score;
        best = pos;
      }
    }
    return best;
  }

  private synthesizeFrames(rate: number, includePartialEnd: boolean): Float32Array[] {
    const pieces: Float32Array[] = [];
    const { half, frameLen, searchRadius, win } = this;

    if (!this.initialized) {
      if (this.buf.length < frameLen) return pieces;
      pieces.push(this.buf.slice(0, half));
      this.ref = this.buf.slice(half, frameLen);
      for (let i = 0; i < half; i++) {
        this.outTail[i] = this.ref[i] * win[half + i];
      }
      this.inPos = half * rate;
      this.initialized = true;
    }

    const limit = includePartialEnd ? 0 : searchRadius;
    while (Math.round(this.inPos) + limit + frameLen <= this.buf.length) {
      const center = Math.round(this.inPos);
      const best = this.bestOffset(center);
      const frameOut = new Float32Array(half);
      for (let i = 0; i < half; i++) {
        frameOut[i] = this.outTail[i] + this.buf[best + i] * win[i];
      }
      pieces.push(frameOut);

      for (let i = 0; i < half; i++) {
        const sample = this.buf[best + half + i];
        this.ref[i] = sample;
        this.outTail[i] = sample * win[half + i];
      }
      this.inPos += half * rate;
    }

    const drop = Math.max(0, Math.floor(this.inPos) - searchRadius);
    if (drop > 0) {
      this.buf = this.buf.slice(drop);
      this.inPos -= drop;
    }
    return pieces;
  }

  process(input: Float32Array, rate: number, sampleRate: number): StretchChunk {
    const clampedRate = Math.max(0.5, Math.min(2.5, rate));
    if (!this.initialized && this.buf.length === 0 && Math.abs(clampedRate - 1) < 0.01) {
      this.lastRate = 1;
      return { output: input, sourceSamples: input.length };
    }
    this.configure(sampleRate);
    this.lastRate = clampedRate;
    this.append(input);

    const pieces = this.synthesizeFrames(clampedRate, false);
    const output = concatFloat32(pieces);
    return { output, sourceSamples: Math.round(output.length * clampedRate) };
  }

  flush(): StretchChunk {
    if (!this.initialized) {
      const output = this.buf;
      this.reset();
      return { output, sourceSamples: output.length };
    }
    const pieces = this.synthesizeFrames(this.lastRate, true);
    pieces.push(this.outTail.slice());
    const output = concatFloat32(pieces);
    const sourceSamples = Math.round(output.length * this.lastRate);
    this.reset();
    return { output, sourceSamples };
  }

  reset(): void {
    this.buf = new Float32Array(0);
    if (this.ref.length) this.ref.fill(0);
    if (this.outTail.length) this.outTail.fill(0);
    this.initialized = false;
    this.inPos = 0;
    this.lastRate = 1;
  }
}

function concatFloat32(chunks: Float32Array[]): Float32Array {
  if (chunks.length === 0) return new Float32Array(0);
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
