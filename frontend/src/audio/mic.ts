// Microphone + voice activity detection (Silero VAD running in the browser).
//
// Callbacks, in the order they fire for one utterance:
//   onSpeechStart  voice detected (may still turn out to be a cough)
//   onSpeechReal   long enough to be real speech -> commit the barge-in
//   onMisfire      it was too short -> undo onSpeechStart
//   onUtterance    speech ended -> WAV bytes of the whole utterance (16 kHz)
//
// Echo: the browser's echoCancellation is on, but headphones work best;
// otherwise the tutor's own voice can trigger the VAD.

import { MicVAD } from "@ricky0123/vad-web";
import { encodeWav } from "./wav";

const VAD_SAMPLE_RATE = 16000; // vad-web always delivers 16 kHz audio
const ASSET_PATH = "/vad/"; // filled by scripts/copy-vad-assets.mjs

export interface MicCallbacks {
  onSpeechStart: () => void;
  onSpeechReal: () => void;
  onMisfire: () => void;
  onUtterance: (wav: Uint8Array) => void;
}

export class Mic {
  private vad: MicVAD | null = null;

  async start(cb: MicCallbacks): Promise<void> {
    if (!this.vad) {
      this.vad = await MicVAD.new({
        baseAssetPath: ASSET_PATH,
        onnxWASMBasePath: ASSET_PATH,
        model: "v5",
        startOnLoad: false,
        onSpeechStart: cb.onSpeechStart,
        onSpeechRealStart: cb.onSpeechReal,
        onVADMisfire: cb.onMisfire,
        onSpeechEnd: (audio: Float32Array) => cb.onUtterance(encodeWav(audio, VAD_SAMPLE_RATE)),
      });
    }
    await this.vad.start();
  }

  async pause(): Promise<void> {
    await this.vad?.pause();
  }

  async destroy(): Promise<void> {
    await this.vad?.destroy();
    this.vad = null;
  }
}
