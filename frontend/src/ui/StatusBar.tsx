// The line along the bottom of a screen: where you are, and the keys that work right now. The keys are buttons too.
// It can be switched off (Settings, Look); the keys keep working.

import { useEffect, useRef, type ReactNode } from "react";
import { useSettings } from "../settings/SettingsContext";
import { isTyping } from "./controls";

export interface KeyHint { keys: string; label: string; run: () => void }

export function StatusBar({ children, keys }: { children: ReactNode; keys: readonly (KeyHint | false | undefined)[] }) {
  const { settings } = useSettings();
  if (!settings.look.status) return null;
  return (
    <footer className="status-bar">
      <span>{children}</span>
      <div className="status-keys">
        {keys.map((k) => k && <button key={k.keys + k.label} type="button" onClick={k.run}><kbd>{k.keys}</kbd>{k.label}</button>)}
      </div>
    </footer>
  );
}

/** Single keys for a screen without a lesson. Off while typing and under a dialog. */
export function useKeys(keys: Record<string, (() => void) | false | undefined>): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector(".scrim:not(.leaving)")) return;
      const run = latest.current[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
