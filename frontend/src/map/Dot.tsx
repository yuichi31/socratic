// A concept or a skill as a dot that fills up: the sign for how well something is known, everywhere in the app.

import type { MapConcept } from "../api";

export const TIER: Record<MapConcept["tier"], string> = { solid: "Solid", growing: "Getting there", shaky: "Shaky", new: "Not tested yet" };
const R = 12;

export function Dot({ tier, score }: { tier: MapConcept["tier"]; score?: number }) {
  const full = score ?? { new: 0, shaky: 25, growing: 60, solid: 100 }[tier];
  // The surface of the ink, as a chord of the circle.
  const y = R - (Math.max(0, Math.min(100, full)) / 100) * R * 2, x = Math.sqrt(Math.max(0, R * R - y * y));
  return (
    <svg className={`level ${tier}`} width="18" height="18" viewBox="-14 -14 28 28" aria-hidden="true">
      <circle className="cup" r={R} />
      {full >= 99 ? <circle className="ink" r={R} /> : full > 0 && <path className="ink" d={`M${-x} ${y}A${R} ${R} 0 ${y < 0 ? 1 : 0} 0 ${x} ${y}Z`} />}
      <circle className="rim" r={R} />
    </svg>
  );
}
