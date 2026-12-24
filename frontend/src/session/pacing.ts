// How long to stay on a slide after the tutor has finished, when the lesson moves on by itself. Pure; tested.

/** The last seconds are counted down on screen, so nobody is moved without warning. */
export const COUNTDOWN_S = 3;
const READ_MS_PER_WORD = 270; // an easy 220 words a minute
const READ_MAX_MS = 60_000;

/** After listening, a short pause. After a reply that made no sound, time to read it. */
export function stayMs(text: string, heard: boolean): number {
  const pause = COUNTDOWN_S * 1000;
  if (heard) return pause;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(READ_MAX_MS, pause + words * READ_MS_PER_WORD);
}
