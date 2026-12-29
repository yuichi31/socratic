// Settings, Look: ready-made looks first, then every part of one. Each change shows at once on the screen behind.

import type { CSSProperties, ReactNode } from "react";
import { Choice, Switch } from "../ui/controls";
import { activeLook, isColour, onSignal, READY_LOOKS, SIGNALS, type Look } from "./look";
import { useSettings } from "./SettingsContext";

type RowOf = (props: { label: string; hint?: string; children: (id: string) => ReactNode; stacked?: boolean }) => ReactNode;

type Shown = Pick<Look, "black" | "contrast" | "signal" | "tone">;
const HUES: Record<Look["tone"], [paper: string, ink: string]> = { warm: ["0.013 82", "0.026 172"], rose: ["0.012 25", "0.04 340"], green: ["0.014 135", "0.03 160"], cool: ["0.009 245", "0.04 262"], neutral: ["0 0", "0 0"] };
/** The colours of a look, for its picture: desk, sheet, ink, signal (styles/tokens.css has the real ones). */
function colours(l: Shown, dark: boolean) {
  const [paper, ink] = HUES[l.tone], high = l.contrast === "high";
  const [desk, sheet, words] = dark ? [l.black ? 0 : 0.18, l.black ? 0.165 : 0.23, high ? 1 : 0.92] : [0.93, high ? 1 : 0.975, high ? 0.12 : 0.3];
  return { "--p-desk": `oklch(${desk} ${paper})`, "--p-page": `oklch(${sheet} ${paper})`, "--p-ink": `oklch(${words} ${dark ? "0.02 88" : ink})`, "--p-signal": l.signal };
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
  const toggle = (label: string, hint: string | undefined, key: "black" | "numbers" | "status" | "sculptures" | "opening" | "sounds") => (
    <Row label={label} hint={hint}>{(id) => <Switch labelledBy={id} checked={look[key]} onChange={(v) => set({ [key]: v })} />}</Row>
  );

  return (
    <>
      <div className="looks" role="radiogroup" aria-label="Ready-made looks">
        {READY_LOOKS.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={now === r.id} className={`look corners-${r.look.corners}`} onClick={() => set(r.look)}
            style={colours(r.look, r.look.theme === "dark" || (r.look.theme === "system" && dark)) as CSSProperties}>
            <span className="look-pic" aria-hidden="true"><span><i /><i /><u /></span></span>
            {r.name}
          </button>
        ))}
      </div>
      {pick("Theme", "theme", [["system", "Device"], ["light", "Light"], ["dark", "Dark"]])}
      {dark && toggle("Black, not grey", "For dark rooms and OLED screens", "black")}
      <Row label="Signal colour" hint="Questions, and where you are" stacked>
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
      {toggle("Sculptures", "Every topic has one. Getting things right frees it from the stone.", "sculptures")}
      {look.sculptures && pick("Stone", "stone", [["auto", "By theme"], ["marble", "Marble"], ["obsidian", "Obsidian"]])}
      {look.sculptures && look.motion !== "off" && toggle("Opening", "The stone breaks open when the app starts", "opening")}
      {look.sculptures && toggle("Sound of the stone", undefined, "sounds")}
      {pick("Paper", "tone", [["warm", "Oat"], ["rose", "Rose"], ["green", "Sage"], ["cool", "Mist"], ["neutral", "Grey"]])}
      {pick("Contrast", "contrast", [["soft", "Soft"], ["normal", "Normal"], ["high", "High"]])}
      {pick("Letters", "letters", [["crisp", <span key="c" className="face-crisp">Crisp</span>], ["soft", <span key="s" className="face-soft">Soft</span>], ["mono", <span key="m" className="face-mono">Mono</span>]])}
      {pick("Lesson text", "reading", [["sans", "Same"], ["serif", <span key="s" className="face-serif">Book</span>], ["legible", <span key="l" className="face-legible">Legible</span>]])}
      {pick("Text size", "textSize", [["s", "S"], ["m", "M"], ["l", "L"], ["xl", "XL"]])}
      {pick("Spacing", "spacing", [["compact", "Compact"], ["regular", "Regular"], ["roomy", "Roomy"]])}
      {pick("Corners", "corners", [["round", "Round"], ["soft", "Soft"], ["square", "Square"]])}
      {pick("Motion", "motion", [["off", "Off"], ["quick", "Quick"], ["smooth", "Smooth"]])}
      {toggle("Numbers in the margin", "3a is the first thing said on slide 3. Press one to ask about it.", "numbers")}
      {toggle("Status bar", "Where you are, and the keys that work", "status")}
    </>
  );
}
