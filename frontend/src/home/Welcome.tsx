// First visit: choose a way of working. Everything in it can be changed later, one setting at a time.

import type { CSSProperties } from "react";
import { LayoutSketch } from "../settings/LayoutSketch";
import { applyPreset, merge, PRESETS } from "../settings/schema";
import { useSettings } from "../settings/SettingsContext";
import { useOpening } from "../ui/opening";
import { Gallery, OpeningWord } from "./Gallery";

export function Welcome() {
  const { settings, replace, update } = useSettings(), opening = useOpening();
  return (
    <div className="home welcome" data-opening={opening ?? undefined}>
      {opening && <OpeningWord />}
      <main className="home-main">
        <div className="welcome-left">
          <h1>How do you like to learn?</h1>
          <p className="lead">Pick one. You can change everything later.</p>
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
        </div>
        {settings.look.sculptures && <Gallery arrives={opening === "forming"} />}
      </main>
    </div>
  );
}
