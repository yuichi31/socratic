import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, encodeWav, pcm16Base64ToFloat32 } from "./wav";

describe("encodeWav", () => {
  it("writes a 16-bit mono PCM header and clamps samples", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
    const view = new DataView(wav.buffer);
    const ascii = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
    expect(ascii(0)).toBe("RIFF");
    expect(ascii(8)).toBe("WAVE");
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767]);
  });
});

describe("pcm round trip", () => {
  it("decodes base64 s16le into floats", () => {
    const bytes = new Uint8Array([0x00, 0x40, 0x00, 0xc0]); // 16384, -16384
    expect(Array.from(pcm16Base64ToFloat32(bytesToBase64(bytes)))).toEqual([0.5, -0.5]);
  });

  it("base64 helpers are inverse", () => {
    const bytes = new Uint8Array(70000).map((_, i) => i % 251);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
});
