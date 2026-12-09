// Microphone + voice activity detection (Silero VAD running in the browser).
//
// Callbacks, in the order they fire for one utterance:
//   onSpeechStart  voice detected (may still turn out to be a cough)
//   onSpeechReal   long enough to be real speech -> commit the barge-in
//   onMisfire      it was too short -> undo onSpeechStart
//   onUtterance    speech ended -> WAV bytes of the whole utterance (16 kHz)
//
// Echo: the browser's echoCancellation is on, and VAD thresholds tighten while
// the tutor is speaking so speaker bleed does not self-interrupt the tutor.

import { MicVAD } from "@ricky0123/vad-web";
import { encodeWav } from "./wav";

const VAD_SAMPLE_RATE = 16000; // vad-web always delivers 16 kHz audio
const ASSET_PATH = "/vad/"; // filled by scripts/copy-vad-assets.mjs

const IDLE_VAD = {
  positiveSpeechThreshold: 0.55,
  negativeSpeechThreshold: 0.35,
  minSpeechMs: 300,
  redemptionMs: 800,
};

const SPEAKING_VAD = {
  positiveSpeechThreshold: 0.82,
  negativeSpeechThreshold: 0.6,
  minSpeechMs: 450,
  redemptionMs: 800,
};

export interface MicCallbacks {
  onSpeechStart: () => void;
  onSpeechReal: () => void;
  onMisfire: () => void;
  onUtterance: (wav: Uint8Array) => void;
}

export class Mic {
  private vad: MicVAD | null = null;
  private tutorSpeaking = false;

  async start(cb: MicCallbacks): Promise<void> {
    if (!this.vad) {
      const opts = this.tutorSpeaking ? SPEAKING_VAD : IDLE_VAD;
      this.vad = await MicVAD.new({
        baseAssetPath: ASSET_PATH,
        onnxWASMBasePath: ASSET_PATH,
        model: "v5",
        startOnLoad: false,
        ...opts,
        onSpeechStart: cb.onSpeechStart,
        onSpeechRealStart: cb.onSpeechReal,
        onVADMisfire: cb.onMisfire,
        onSpeechEnd: (audio: Float32Array) => cb.onUtterance(encodeWav(audio, VAD_SAMPLE_RATE)),
      });
    }
    this.vad.setOptions(this.tutorSpeaking ? SPEAKING_VAD : IDLE_VAD);
    await this.vad.start();
  }

  setTutorSpeaking(speaking: boolean): void {
    if (this.tutorSpeaking === speaking) return;
    this.tutorSpeaking = speaking;
    this.vad?.setOptions(speaking ? SPEAKING_VAD : IDLE_VAD);
  }

  async pause(): Promise<void> {
    await this.vad?.pause();
  }

  async destroy(): Promise<void> {
    await this.vad?.destroy();
    this.vad = null;
  }
}
