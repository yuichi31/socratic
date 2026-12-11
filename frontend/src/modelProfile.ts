// What the header pill says about the model profile. Pure, so it is unit-tested without React.
// Expensive mode shows nothing: the pill is only a warning that test models are in use.
import type { Health } from "./api";

export interface ModelProfileBadge {
  label: string;
  tooltip: string;
}

export const SWITCH_HINT = "Switch: restart with scripts/start.sh --expensive";

export function modelProfileBadge(health: Health | null): ModelProfileBadge | null {
  if (!health || !health.model_profile || health.model_profile === "expensive") return null;
  const label = health.model_profile === "free" ? "Free-tier models" : "Test models (cheap)";
  const models = Object.entries(health.models ?? {})
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([role, model]) => `${role}: ${model}`);
  return { label, tooltip: [...models, SWITCH_HINT].join("\n") };
}
