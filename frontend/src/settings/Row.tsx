// One line of settings: what it is called, what it does, and the control.

import { useId, type ReactNode } from "react";

export function Row({ label, hint, children, stacked = false }: {
  label: string; hint?: string; children: (id: string) => ReactNode; stacked?: boolean;
}) {
  const id = useId();
  return (
    <div className={stacked ? "set-row stacked" : "set-row"}>
      <div className="set-copy">
        <span id={id} className="set-label">{label}</span>
        {hint && <span className="set-hint">{hint}</span>}
      </div>
      {children(id)}
    </div>
  );
}
