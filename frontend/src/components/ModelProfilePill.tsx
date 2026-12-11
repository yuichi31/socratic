import type { Health } from "../api";
import { modelProfileBadge } from "../modelProfile";

/** Shows which test models the server is using, with the effective models in its tooltip. */
export function ModelProfilePill({ health }: { health: Health | null }) {
  const badge = modelProfileBadge(health);
  if (!badge) return null;
  return (
    <span className="pill-model mono small" title={badge.tooltip}>
      {badge.label}
    </span>
  );
}
