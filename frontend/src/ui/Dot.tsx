// A concept or a skill as a cell that fills up: the sign for how well something is known, everywhere in the app.

import type { MapConcept } from "../api";

export const TIER: Record<MapConcept["tier"], string> = { solid: "Solid", growing: "Getting there", shaky: "Shaky", new: "Not tested yet" };
const R = 12;

export function Dot({ tier, score }: { tier: MapConcept["tier"]; score?: number }) {
  const full = score ?? { new: 0, shaky: 25, growing: 60, solid: 100 }[tier];
  const high = (Math.max(0, Math.min(100, full)) / 100) * R * 2;
  return (
    <svg className={`level ${tier}`} width="14" height="14" viewBox="-13 -13 26 26" aria-hidden="true">
      <g className="cell">
        <rect className="cup" x={-R} y={-R} width={R * 2} height={R * 2} />
        <rect className="ink" x={-R} y={R - high} width={R * 2} height={high} />
      </g>
      <rect className="rim" x={-R} y={-R} width={R * 2} height={R * 2} />
    </svg>
  );
}
