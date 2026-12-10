// Plain microphone recording (MediaRecorder) for hold-to-talk and teach-back answers.
// Unlike the VAD mic, this acquires the mic only while held and releases all tracks on stop.

export class Recorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;

  async start(): Promise<void> {
    if (this.stream || this.recorder) this.abort();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.stream = stream;
    this.chunks = [];
    try {
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.chunks.push(e.data);
      };
      this.recorder = recorder;
      recorder.start();
    } catch (err) {
      this.abort();
      throw err;
    }
  }

  /** Stop and return the recording (typically audio/webm with Opus). */
  stop(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const recorder = this.recorder;
      const stream = this.stream;
      const releaseTracks = () => {
        stream?.getTracks().forEach((t) => t.stop());
        if (this.stream === stream) this.stream = null;
        if (this.recorder === recorder) this.recorder = null;
      };
      if (!recorder || recorder.state === "inactive") {
        releaseTracks();
        reject(new Error("not recording"));
        return;
      }
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" });
        this.chunks = [];
        releaseTracks();
        resolve(blob);
      };
      recorder.onerror = () => {
        this.chunks = [];
        releaseTracks();
        reject(new Error("recording failed"));
      };
      recorder.stop();
    });
  }

  abort(): void {
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder) {
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
      if (recorder.state === "recording") {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.chunks = [];
  }

  get recording(): boolean {
    return this.recorder?.state === "recording";
  }
}
