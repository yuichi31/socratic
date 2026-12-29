// The one question about the student themselves, asked once: when they have said what they want to understand, not
// before. Everything in it can be changed later, one setting at a time.

import { LayoutSketch } from "../settings/LayoutSketch";
import { applyPreset, merge, PRESETS } from "../settings/schema";
import { useSettings } from "../settings/SettingsContext";

export function WayPicker({ onPicked }: { onPicked: () => void }) {
  const { settings, replace, update } = useSettings();
  return (
    <div className="intake-stage">
      <h1>First, how do you like to learn?</h1>
      <div className="ways">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" className="way-card" onClick={() => { replace(merge(applyPreset(settings, p), { onboarded: true })); onPicked(); }}>
            <LayoutSketch layout={p.patch.layout ?? "split"} quizzes={p.patch.quizzes?.where === "chat"} />
            <span><strong>{p.name}</strong><span>{p.summary}</span></span>
          </button>
        ))}
      </div>
      <button type="button" className="link" onClick={() => { update({ onboarded: true }); onPicked(); }}>Any way is fine</button>
    </div>
  );
}
