// Plain microphone recording (MediaRecorder) for the teach-back answer.
// Unlike the VAD mic, this records one continuous explanation until stopped.

export class Recorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    this.chunks = [];
    this.recorder = new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start();
  }

  /** Stop and return the recording (typically audio/webm with Opus). */
  stop(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const recorder = this.recorder;
      if (!recorder) return reject(new Error("not recording"));
      recorder.onstop = () => {
        this.stream?.getTracks().forEach((t) => t.stop());
        resolve(new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" }));
        this.recorder = null;
      };
      recorder.stop();
    });
  }

  abort(): void {
    const recorder = this.recorder;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state === "recording") recorder.stop();
      this.recorder = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.chunks = [];
  }

  get recording(): boolean {
    return this.recorder?.state === "recording";
  }
}
