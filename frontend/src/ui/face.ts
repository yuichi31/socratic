// The app's typeface for things that are measured or drawn by script: a canvas knows nothing of CSS variables.

const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** A canvas font in the face the interface is set in. */
export const face = (weight: number, px: number): string => `${weight} ${px}px ${token("--face") || "sans-serif"}`;

const MONO_EM = 0.6; // every letter of the mono end of the typeface

/** How wide words are in it, in whichever letters the student picked (a canvas that isn't on the page is always at the sans end of the soft ones). */
export function ruler(weight: number, px: number): (text: string) => number {
  const pen = document.createElement("canvas").getContext("2d")!, mono = Number(token("--m-words")) || 0;
  pen.font = face(weight, px);
  return (text) => pen.measureText(text).width * (1 - mono) + text.length * px * MONO_EM * mono;
}
