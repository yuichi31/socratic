// The settings panel. It opens beside the lesson rather than over it, so every change shows at once.
//
// One section per question the student might have ("how does it teach?", "when am I quizzed?"), with the
// presets first: most people should only ever need those.

import { useId, useRef, type CSSProperties, type ReactNode } from "react";
import type { Health } from "../api";
import { modelProfileBadge } from "../modelProfile";
import { Choice, Sheet, Switch } from "../ui/controls";
import { IconLayoutChat, IconLayoutSlides, IconLayoutSplit } from "../components/Icons";
import { useSettings } from "./SettingsContext";
import {
  ABOUT_MAX, activePreset, applyPreset, DEFAULTS, merge, PRESETS, RATE_MAX, RATE_MIN, VOICES, type Settings,
} from "./schema";
import { LayoutSketch } from "./LayoutSketch";

const SECTIONS = ["Style", "Tutor", "Quizzes", "Voice", "Tools", "Look"] as const;

function Row({ label, hint, children, stacked = false }: {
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

export const LAYOUTS = [
  { id: "split", label: "Side by side", icon: <IconLayoutSplit size={18} /> },
  { id: "chat", label: "One thread", icon: <IconLayoutChat size={18} /> },
  { id: "slides", label: "Slides", icon: <IconLayoutSlides size={18} /> },
] as const;

export function SettingsSheet({ health, onClose }: { health: Health | null; onClose: () => void }) {
  const { settings: s, update, replace } = useSettings();
  const sections = useRef<Record<string, HTMLElement | null>>({});
  const preset = activePreset(s);
  const models = modelProfileBadge(health);

  const toggle = (label: string, hint: string | undefined, checked: boolean, onChange: (v: boolean) => void, disabled = false) => (
    <Row label={label} hint={hint}>
      {(id) => <Switch labelledBy={id} checked={checked} onChange={onChange} disabled={disabled} />}
    </Row>
  );
  const tool = (key: keyof Settings["tools"], label: string, hint?: string, disabled = false) =>
    toggle(label, hint, s.tools[key], (v) => update({ tools: { [key]: v } }), disabled);

  const section = (name: (typeof SECTIONS)[number], children: ReactNode) => (
    <section className="set-section" ref={(el) => void (sections.current[name] = el)} aria-label={name}>
      <h3>{name}</h3>
      {children}
    </section>
  );

  return (
    <Sheet title="Settings" onClose={onClose}>
      <nav className="set-nav" aria-label="Settings sections">
        {SECTIONS.map((name) => (
          <button key={name} type="button" onClick={() => sections.current[name]?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            {name}
          </button>
        ))}
      </nav>

      {section("Style", (
        <>
          <p className="set-intro">Start from a way of working, then change anything below.</p>
          <div className="presets" role="radiogroup" aria-label="Way of working">
            {PRESETS.map((p) => (
              <button
                key={p.id} type="button" role="radio" aria-checked={preset === p.id} className="preset"
                onClick={() => replace(applyPreset(s, p))}
              >
                <LayoutSketch layout={p.patch.layout ?? "split"} quizzes={p.patch.quizzes?.where === "chat"} />
                <span>
                  <strong>{p.name}</strong>
                  <span>{p.summary}</span>
                </span>
              </button>
            ))}
          </div>
          <Row label="Layout" stacked>
            {() => (
              <Choice fill label="Layout" value={s.layout} onChange={(layout) => update({ layout })}
                options={LAYOUTS.map((l) => ({ id: l.id, label: <>{l.icon} {l.label}</> }))} />
            )}
          </Row>
        </>
      ))}

      {section("Tutor", (
        <>
          <Row label="How much it asks" hint={{
            explain: "Teaches first, and only checks what is easy to get wrong.",
            balanced: "Explains, then asks you to use the idea.",
            ask: "Asks you to work things out before it explains them.",
          }[s.tutor.questioning]} stacked>
            {() => (
              <Choice fill label="How much it asks" value={s.tutor.questioning}
                onChange={(questioning) => update({ tutor: { questioning } })}
                options={[{ id: "explain", label: "Mostly explain" }, { id: "balanced", label: "Balanced" }, { id: "ask", label: "Mostly ask" }]} />
            )}
          </Row>
          <Row label="Tries before it explains" hint="Hints don't count as a try." stacked>
            {() => (
              <Choice fill label="Tries before it explains" value={s.tutor.patience}
                onChange={(patience) => update({ tutor: { patience } })}
                options={([1, 2, 3, 4] as const).map((n) => ({ id: n, label: String(n) }))} />
            )}
          </Row>
          <Row label="Length of replies" stacked>
            {() => (
              <Choice fill label="Length of replies" value={s.tutor.length}
                onChange={(length) => update({ tutor: { length } })}
                options={[{ id: "brief", label: "Brief" }, { id: "normal", label: "Normal" }, { id: "detailed", label: "Detailed" }]} />
            )}
          </Row>
          <Row label="About you" hint="The tutor uses this to pick examples and pace." stacked>
            {(id) => (
              <textarea className="field" aria-labelledby={id} rows={3} maxLength={ABOUT_MAX} value={s.tutor.about}
                placeholder="I know Python well, my calculus is rusty, and I remember things best through real systems."
                onChange={(e) => update({ tutor: { about: e.target.value } })} />
            )}
          </Row>
          {toggle("Ask what I know first", "Two or three questions before a new lecture is built, so it starts in the right place.",
            s.tutor.askFirst, (askFirst) => update({ tutor: { askFirst } }))}
        </>
      ))}

      {section("Quizzes", (
        <>
          <Row label="Where they appear" hint={{
            chat: "Single questions, as cards in the conversation.",
            chapter: "A set of 5 to 10 questions at the end of each chapter.",
            off: "No quizzes unless you ask for one.",
          }[s.quizzes.where]} stacked>
            {() => (
              <Choice fill label="Where quizzes appear" value={s.quizzes.where}
                onChange={(where) => update({ quizzes: { where } })}
                options={[{ id: "chat", label: "In the chat" }, { id: "chapter", label: "After chapters" }, { id: "off", label: "Off" }]} />
            )}
          </Row>
          {s.quizzes.where === "chat" && (
            <>
              <Row label="How often" stacked>
                {() => (
                  <Choice fill label="How often" value={s.quizzes.every} onChange={(every) => update({ quizzes: { every } })}
                    options={[{ id: 1, label: "Every slide" }, { id: 2, label: "2 slides" }, { id: 3, label: "3 slides" }, { id: 5, label: "5 slides" }]} />
                )}
              </Row>
              <Row label="Kind of question" stacked>
                {() => (
                  <Choice fill label="Kind of question" value={s.quizzes.kind} onChange={(kind) => update({ quizzes: { kind } })}
                    options={[{ id: "mcq", label: "Pick one" }, { id: "short_answer", label: "Write it" }, { id: "mixed", label: "Both" }]} />
                )}
              </Row>
            </>
          )}
          {tool("reviewCards", "Review cards", "What you miss comes back on later days, spaced out.")}
        </>
      ))}

      {section("Voice", (
        <>
          {toggle("Speak replies", s.voice.speak ? undefined : "Text only. No speech is generated.", s.voice.speak, (speak) => update({ voice: { speak } }))}
          {s.voice.speak && (
            <>
              <Row label="Voice">
                {(id) => (
                  <select className="field narrow" aria-labelledby={id} value={s.voice.name} onChange={(e) => update({ voice: { name: e.target.value } })}>
                    {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}, {v.hint}</option>)}
                  </select>
                )}
              </Row>
              <Row label="Speed" hint={`${s.voice.rate.toFixed(2).replace(/0$/, "")} times`}>
                {(id) => (
                  <input type="range" className="narrow" aria-labelledby={id} min={RATE_MIN} max={RATE_MAX} step={0.05} value={s.voice.rate}
                    style={{ "--done": `${((s.voice.rate - RATE_MIN) / (RATE_MAX - RATE_MIN)) * 100}%` } as CSSProperties}
                    onChange={(e) => update({ voice: { rate: Number(e.target.value) } })} />
                )}
              </Row>
            </>
          )}
          <Row label="How you talk to it" hint={{
            hold: "Hold Space, or the microphone button, while you speak.",
            handsfree: "The microphone listens and sends when you pause. Interrupt whenever you like.",
            off: "Typing only. The microphone button is hidden.",
          }[s.voice.input]} stacked>
            {() => (
              <Choice fill label="How you talk to it" value={s.voice.input} onChange={(input) => update({ voice: { input } })}
                options={[{ id: "hold", label: "Hold to talk" }, { id: "handsfree", label: "Hands-free" }, { id: "off", label: "Type" }]} />
            )}
          </Row>
          {toggle("Explain each slide on arrival", undefined, s.voice.narrate,
            (narrate) => update({ voice: narrate ? { narrate } : { narrate, advance: false } }))}
          {toggle("Move on by itself", "Goes to the next slide when the explanation ends.", s.voice.advance,
            (advance) => update({ voice: advance ? { advance, narrate: true } : { advance } }))}
        </>
      ))}

      {section("Tools", (
        <>
          <p className="set-intro">Anything you turn off disappears from the screen, shortcuts included.</p>
          {tool("outline", "Outline", "Chapters, what you've understood, and what to fix.")}
          {tool("notes", "Notes")}
          {tool("autoNotes", "The tutor takes notes for you", undefined, !s.tools.notes)}
          {tool("notesUnderSlide", "Note lines under the slide", undefined, !s.tools.notes)}
          {tool("sketchpad", "Sketchpad", "Draw what you think is going on and have it checked.")}
          {tool("markup", "Draw on slides")}
          {tool("tutorMarks", "The tutor points at the slide", "Circles and arrows while it explains.")}
          {tool("diagrams", "The tutor draws diagrams")}
          {tool("factChecks", "Check slide claims on the web")}
          {tool("cost", "Show cost and response time")}
        </>
      ))}

      {section("Look", (
        <>
          <Row label="Theme" stacked>
            {() => (
              <Choice fill label="Theme" value={s.look.theme} onChange={(theme) => update({ look: { theme } })}
                options={[{ id: "system", label: "Match device" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }]} />
            )}
          </Row>
          <Row label="Your ink" hint="The colour of your words in a conversation.">
            {(id) => (
              <div className="inks" role="radiogroup" aria-labelledby={id}>
                {(["blue", "green", "plum", "graphite"] as const).map((ink) => (
                  <button key={ink} type="button" role="radio" aria-checked={s.look.ink === ink} aria-label={ink} title={ink}
                    className={`ink ${ink}`} onClick={() => update({ look: { ink } })} />
                ))}
              </div>
            )}
          </Row>
          <Row label="Reading face" stacked>
            {() => (
              <Choice fill label="Reading face" value={s.look.reading} onChange={(reading) => update({ look: { reading } })}
                options={[
                  { id: "serif", label: <span className="face-serif">Book</span> },
                  { id: "sans", label: <span className="face-sans">Plain</span> },
                  { id: "legible", label: <span className="face-legible">Extra legible</span> },
                ]} />
            )}
          </Row>
          <Row label="Text size" stacked>
            {() => (
              <Choice fill label="Text size" value={s.look.textSize} onChange={(textSize) => update({ look: { textSize } })}
                options={[{ id: "s", label: "Small" }, { id: "m", label: "Medium" }, { id: "l", label: "Large" }, { id: "xl", label: "Largest" }]} />
            )}
          </Row>
          {toggle("Reduce motion", undefined, s.look.calm, (calm) => update({ look: { calm } }))}
        </>
      ))}

      <footer className="set-foot">
        {models && <p className="muted small" title={models.tooltip}>Running on {models.label.toLowerCase()}. Start the server with --expensive for the full models.</p>}
        <button type="button" className="btn" onClick={() => replace(merge(DEFAULTS, { onboarded: true }))}>Reset everything</button>
      </footer>
    </Sheet>
  );
}
