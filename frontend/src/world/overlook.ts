// Looking at a place from above: the same view as the flat sums that put names on the page (tree/grove.ts, map/view.ts),
// as a camera of the room. The place is turned, not the camera, so the light always comes from the same side.

import type { V3 } from "./gl";
import type { Camera } from "./room";

const AWAY = 24; // of the camera, in the room's measure
const STEEPEST = 1.553; // straight down there is no way up

export interface Overlook {
  /** The part of the page it is seen in. */
  box: { left: number; top: number; width: number; height: number };
  /** Pixels to a unit of the place in its middle, and how many units away the eye is. */
  k: number; eye: number;
  /** Above the horizon, in radians, and at what height it looks. */
  up: number; z?: number;
}
/** Units of the place in the room's measure. */
export const scaleOf = (eye: number) => AWAY / eye;

export function overlook({ box, k, eye, up, z = 0 }: Overlook, page: { w: number; h: number }): Camera {
  const e = Math.min(STEEPEST, up), y = z * scaleOf(eye), at: V3 = [0, y, 0];
  return {
    eye: [0, y + Math.sin(e) * AWAY, Math.cos(e) * AWAY], at, fov: 2 * Math.atan(page.h / (2 * k * eye)),
    shift: [((box.left + box.width / 2) / page.w) * 2 - 1, 1 - ((box.top + box.height / 2) / page.h) * 2],
  };
}
