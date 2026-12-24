// First visit: choose a way of working. Everything in it can be changed later, one setting at a time.

import type { CSSProperties } from "react";
import { LayoutSketch } from "../settings/LayoutSketch";
import { applyPreset, merge, PRESETS } from "../settings/schema";
import { useSettings } from "../settings/SettingsContext";

export function Welcome() {
  const { settings, replace, update } = useSettings();
  return (
    <main className="welcome">
      <h1>How do you like to learn?</h1>
      <p className="lead">Pick the closest one. You can switch at any time, and turn off anything you don't want to see.</p>
      <div className="welcome-grid">
        {PRESETS.map((p, i) => (
          <button key={p.id} type="button" className="welcome-card" style={{ "--n": i } as CSSProperties} onClick={() => replace(merge(applyPreset(settings, p), { onboarded: true }))}>
            <LayoutSketch layout={p.patch.layout ?? "split"} quizzes={p.patch.quizzes?.where === "chat"} />
            <strong>{p.name}</strong>
            <span>{p.summary}</span>
          </button>
        ))}
      </div>
      <button type="button" className="link" onClick={() => update({ onboarded: true })}>Skip this</button>
    </main>
  );
}
