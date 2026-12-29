// Settings, Look: ready-made looks first, then every part of one. Each change shows at once on the screen behind.

import type { CSSProperties, ReactNode } from "react";
import { Choice, Switch } from "../ui/controls";
import { activeLook, isColour, onSignal, READY_LOOKS, SIGNALS, type Look } from "./look";
import { useSettings } from "./SettingsContext";

type RowOf = (props: { label: string; hint?: string; children: (id: string) => ReactNode; stacked?: boolean }) => ReactNode;

const HUES = { neutral: "0 0", cool: "0.014 250", warm: "0.014 75", green: "0.014 150" };
/** The two greys of a look, for its picture. */
function greys(l: Look | (typeof READY_LOOKS)[number]["look"], dark: boolean) {
  const [page, ink] = dark ? [l.black ? 0 : 0.205, l.contrast === "soft" ? 0.86 : 0.94] : [l.contrast === "high" ? 1 : 0.955, l.contrast === "soft" ? 0.3 : 0.19];
  return { "--p-page": `oklch(${page} ${HUES[l.tone]})`, "--p-ink": `oklch(${ink} ${HUES[l.tone]})`, "--p-signal": l.signal, "--p-on": onSignal(l.signal) };
}

export function LookSettings({ Row }: { Row: RowOf }) {
  const { settings: { look }, update, dark } = useSettings();
  const set = (change: Partial<Look>) => update({ look: change });
  const now = activeLook(look), custom = !SIGNALS.some((s) => s.value === look.signal);
  const pick = <K extends keyof Look>(label: string, key: K, options: readonly (readonly [Look[K] & (string | number), ReactNode])[]) => (
    <Row label={label} stacked>
      {() => <Choice fill label={label} value={look[key] as Look[K] & (string | number)} onChange={(v) => set({ [key]: v } as unknown as Partial<Look>)} options={options.map(([id, says]) => ({ id, label: says }))} />}
    </Row>
  );
  const toggle = (label: string, hint: string | undefined, key: "black" | "margin" | "status") => (
    <Row label={label} hint={hint}>{(id) => <Switch labelledBy={id} checked={look[key]} onChange={(v) => set({ [key]: v })} />}</Row>
  );

  return (
    <>
      <div className="looks" role="radiogroup" aria-label="Ready-made looks">
        {READY_LOOKS.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={now === r.id} className={`look letters-${r.look.letters}`} onClick={() => set(r.look)}
            style={greys(r.look, r.look.theme === "dark" || (r.look.theme === "system" && dark)) as CSSProperties}>
            <span className="look-pic" aria-hidden="true"><b>3a</b><i /><i /><u /></span>
            {r.name}
          </button>
        ))}
      </div>
      {pick("Theme", "theme", [["system", "Device"], ["light", "Light"], ["dark", "Dark"]])}
      {dark && toggle("Black, not grey", "For dark rooms and OLED screens", "black")}
      <Row label="Signal colour" hint="Questions, buttons, where you are" stacked>
        {(id) => (
          <div className="signals" role="radiogroup" aria-labelledby={id}>
            {SIGNALS.map((s) => (
              <button key={s.value} type="button" role="radio" aria-checked={look.signal === s.value} aria-label={s.name} title={s.name} style={{ background: s.value }} onClick={() => set({ signal: s.value })} />
            ))}
            <label className={custom ? "own on" : "own"} title="Your own colour" style={custom ? { background: look.signal, color: onSignal(look.signal) } : undefined}>
              {custom ? "" : "+"}<input type="color" aria-label="Your own colour" value={look.signal} onChange={(e) => isColour(e.target.value) && set({ signal: e.target.value })} />
            </label>
          </div>
        )}
      </Row>
      {pick("Tint of the greys", "tone", [["neutral", "None"], ["cool", "Cool"], ["warm", "Warm"], ["green", "Green"]])}
      {pick("Contrast", "contrast", [["soft", "Soft"], ["normal", "Normal"], ["high", "High"]])}
      {pick("Letters", "letters", [["sans", "Sans"], ["mixed", "Mixed"], ["half", <span key="h" className="face-half">Half</span>], ["mono", <span key="m" className="face-mono">Mono</span>]])}
      {pick("Lesson text", "reading", [["sans", "Same"], ["serif", <span key="s" className="face-serif">Book</span>], ["legible", <span key="l" className="face-legible">Legible</span>]])}
      {pick("Text size", "textSize", [["s", "S"], ["m", "M"], ["l", "L"], ["xl", "XL"]])}
      {pick("Spacing", "spacing", [["compact", "Compact"], ["regular", "Regular"], ["roomy", "Roomy"]])}
      {pick("Corners", "corners", [["square", "Square"], ["soft", "Soft"], ["round", "Round"]])}
      {pick("Motion", "motion", [["off", "Off"], ["quick", "Quick"], ["slow", "Slow"]])}
      {toggle("Numbers in the margin", "3a is the first thing said on slide 3. Press one to ask about it.", "margin")}
      {toggle("Status bar", "Where you are, and the keys that work", "status")}
    </>
  );
}
