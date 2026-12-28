// The lectures built while the demo runs: their slides, for the lesson and for the small pictures in lists.

import type { SlideSpec } from "../src/slides/types";

export const MADE: Record<string, SlideSpec[]> = {};

const LINE = 24; // characters of the headline that fit across a card
const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A card with the slide's headline, where a recorded lecture has a picture. */
export function card(id: string, index: number): string | null {
  const headline = MADE[id]?.[index]?.headline;
  if (!headline) return null;
  const lines: string[] = [""];
  for (const word of headline.replace(/[*$`=]/g, "").split(/\s+/)) {
    if ((lines.at(-1) + word).length > LINE && lines.at(-1)) lines.push("");
    lines.push(`${lines.pop()}${word} `);
  }
  const text = lines.slice(0, 5).map((l, i) => `<tspan x="110" dy="${i ? 122 : 0}">${escaped(l.trim())}</tspan>`).join("");
  const top = 450 - (Math.min(5, lines.length) - 1) * 61 + 34;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" width="1600" height="900"><rect width="1600" height="900" fill="#fff"/><text y="${top}" font-family="Literata, Georgia, serif" font-size="100" font-weight="500" fill="#1d2430">${text}</text></svg>`)}`;
}
