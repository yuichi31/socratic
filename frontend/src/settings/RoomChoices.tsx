// What stands in the room and what it is made of. The same choices are in the settings and on the home screen's own
// page for them (home/MakeYours.tsx).

import { NOBODY, GREAT } from "../world/shapes";
import { useWorld } from "../world/World";
import { Choice, Switch } from "../ui/controls";
import { useHomeView } from "../home/view";
import { useMedia } from "../ui/useMedia";
import { isColour, onSignal, SIGNALS, STONES, type Look } from "./look";
import { Row } from "./Row";
import { useSettings } from "./SettingsContext";
import { onArrows, ShapePicker } from "./ShapePicker";

const NONE = { id: NOBODY, name: "None" };
const STONE_NAMES: Record<Look["stone"], string> = { auto: "Marble by day, obsidian by night", marble: "Marble", sandstone: "Sandstone", terracotta: "Terracotta", slate: "Slate", obsidian: "Obsidian", jade: "Jade", amethyst: "Amethyst" };

export function Colour() {
  const { settings: { look }, update } = useSettings(), custom = !SIGNALS.some((s) => s.value === look.signal);
  const set = (signal: string) => update({ look: { signal } });
  return (
    <Row label="Colour" stacked>
      {(id) => (
        <div className="signals" role="radiogroup" aria-labelledby={id} onKeyDown={onArrows}>
          {SIGNALS.map((s) => <button key={s.value} type="button" role="radio" aria-checked={look.signal === s.value} aria-label={s.name} title={s.name} style={{ background: s.value }} onClick={() => set(s.value)} />)}
          <label className={custom ? "own on" : "own"} title="Your own colour" style={custom ? { background: look.signal, color: onSignal(look.signal) } : undefined}>
            {custom ? "" : "+"}<input type="color" aria-label="Your own colour" value={look.signal} onChange={(e) => isColour(e.target.value) && set(e.target.value)} />
          </label>
        </div>
      )}
    </Row>
  );
}

/** `all`: with the switches, for the settings. */
export function RoomChoices({ all = false }: { all?: boolean }) {
  const { settings: { look }, update } = useSettings(), { view, views } = useHomeView(), world = useWorld(), pointer = useMedia("(hover: hover)");
  const set = (change: Partial<Look>) => update({ look: change });
  return (
    <>
      {all && (
        <Row label="Sculptures and 3D" hint={look.sculptures && !world ? "This browser can't draw them, so every screen is flat." : "Without them every screen is flat."}>
          {(id) => <Switch labelledBy={id} checked={look.sculptures} onChange={(sculptures) => set({ sculptures })} />}
        </Row>
      )}
      {world && (
        <>
          <Row label="Your statue" stacked>{(id) => <ShapePicker labelledBy={id} shapes={GREAT} none={NONE} value={look.figure} onPick={(figure) => set({ figure })} />}</Row>
          <Row label="Stone" stacked>
            {(id) => (
              <div className="stones" role="radiogroup" aria-labelledby={id} onKeyDown={onArrows}>
                {STONES.map((s) => <button key={s} type="button" role="radio" data-is={s} aria-checked={look.stone === s} aria-label={STONE_NAMES[s]} title={STONE_NAMES[s]} tabIndex={look.stone === s ? 0 : -1} onClick={() => set({ stone: s })} />)}
              </div>
            )}
          </Row>
        </>
      )}
      <Colour />
      {!all && (
        <Row label="Light" stacked>
          {() => <Choice fill label="Light" value={look.theme} onChange={(theme) => set({ theme })} options={[{ id: "system", label: "Device" }, { id: "light", label: "Day" }, { id: "dark", label: "Night" }]} />}
        </Row>
      )}
      <Row label="Topics as" stacked>
        {() => <Choice fill label="Topics as" value={view} onChange={(next) => update({ home: { view: next } })} options={views.map((v) => ({ id: v.id, label: v.name }))} />}
      </Row>
      {world && (
        <>
          <Row label="Their shapes" stacked>
            {() => <Choice fill label="Their shapes" value={look.shapes} onChange={(shapes) => set({ shapes })} options={[{ id: "forms", label: "Abstract" }, { id: "solids", label: "Solids" }, { id: "figures", label: "Figures" }]} />}
          </Row>
          {look.motion !== "off" && pointer && (
            <Row label="On hover" stacked>
              {() => <Choice fill label="On hover" value={look.turns} onChange={(turns) => set({ turns })} options={[{ id: "still", label: "Stay still" }, { id: "little", label: "Turn a bit" }, { id: "round", label: "Go round" }]} />}
            </Row>
          )}
        </>
      )}
      {all && world && look.motion !== "off" && look.figure !== NOBODY && <Row label="Opening" hint="Your statue breaks out of the stone when the app starts">{(id) => <Switch labelledBy={id} checked={look.opening} onChange={(opening) => set({ opening })} />}</Row>}
      {all && world && <Row label="Sound of the stone">{(id) => <Switch labelledBy={id} checked={look.sounds} onChange={(sounds) => set({ sounds })} />}</Row>}
    </>
  );
}
