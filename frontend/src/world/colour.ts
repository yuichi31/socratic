// The colours of the page as the graphics card counts them: linear, 0 to 1.

import type { V3 } from "./gl";

let ink: CanvasRenderingContext2D | null = null;
/** Any CSS colour, `var(--…)` included. */
export function linear(css: string): V3 {
  ink ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const probe = document.createElement("i");
  probe.style.color = css;
  document.body.append(probe);
  ink.fillStyle = getComputedStyle(probe).color;
  probe.remove();
  ink.fillRect(0, 0, 1, 1);
  const px = ink.getImageData(0, 0, 1, 1).data;
  return [0, 1, 2].map((i) => { const v = px[i] / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as unknown as V3;
}
