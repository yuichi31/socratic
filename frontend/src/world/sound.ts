// The sound of a chisel, made on the spot: a short knock with some grit in it, and small pieces after it.

let context: AudioContext | null = null;

export function chip(hard: number): void {
  try { context ??= new AudioContext(); } catch { return; }
  const c = context;
  if (c.state === "suspended") { void c.resume(); if (!navigator.userActivation?.hasBeenActive) return; }
  const now = c.currentTime + 0.01, out = c.createGain();
  out.gain.value = 0.16;
  out.connect(c.destination);
  for (let i = 0; i < Math.min(7, 2 + hard); i++) {
    const at = now + (i ? 0.05 + Math.random() * 0.5 : 0), loud = i ? 0.12 + Math.random() * 0.25 : 1, long = i ? 0.05 : 0.11;
    const grit = c.createBufferSource(), length = Math.floor(c.sampleRate * long), data = c.createBuffer(1, length, c.sampleRate), wave = data.getChannelData(0);
    for (let k = 0; k < length; k++) wave[k] = (Math.random() * 2 - 1) * (1 - k / length) ** 5;
    grit.buffer = data;
    const tone = c.createBiquadFilter(), gain = c.createGain();
    tone.type = "bandpass"; tone.frequency.value = i ? 1800 + Math.random() * 2600 : 900; tone.Q.value = i ? 3 : 0.9;
    gain.gain.value = loud;
    grit.connect(tone).connect(gain).connect(out);
    grit.start(at);
    if (i) continue;
    const body = c.createOscillator(), low = c.createGain(); // the stone itself
    body.frequency.setValueAtTime(240, at); body.frequency.exponentialRampToValueAtTime(95, at + 0.09);
    low.gain.setValueAtTime(0.5, at); low.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    body.connect(low).connect(out);
    body.start(at); body.stop(at + 0.18);
  }
}
