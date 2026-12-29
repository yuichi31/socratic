// The room behind the whole app: one canvas that stays while screens come and go. Screens say what stands in it (cast),
// from where it is seen (go), and mark where on the page a sculpture stands (data-stands). Without WebGL2, or with
// sculptures switched off, there is no room, and every screen works without it.

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSettings } from "../settings/SettingsContext";
import type { Part } from "./cast";
import { linear } from "./colour";
import type { Colours } from "./room";
import { Scene, type Spot, type View } from "./scene";
import { chip } from "./sound";

export { YOU } from "./cast";
export type { Part, View };
const World = createContext<Scene | null>(null);
/** The room, or null where there is none. */
export const useWorld = (): Scene | null => useContext(World);

const coloursNow = (): Colours => ({
  air: linear("var(--desk)"), haze: linear("var(--air)"), signal: linear("var(--signal)"), lit: linear("var(--marble)"), unlit: linear("var(--vein)"),
  night: document.documentElement.dataset.theme === "dark", glass: document.documentElement.dataset.stone === "obsidian",
});
const spots = (): Spot[] => [...document.querySelectorAll<HTMLElement>("[data-stands]")].map((el) => ({ id: el.dataset.stands!, box: el.getBoundingClientRect() })).filter((s) => s.box.width > 0 && s.box.height > 0);

export function WorldRoom({ children }: { children: ReactNode }) {
  const { settings } = useSettings(), wanted = settings.look.sculptures, sound = useRef(settings.look.sounds);
  const canvas = useRef<HTMLCanvasElement>(null), [scene, setScene] = useState<Scene | null>(null);
  sound.current = settings.look.sounds;
  useEffect(() => {
    if (!wanted || !canvas.current) return;
    let made: Scene;
    try { made = new Scene(canvas.current); } catch (e) { console.info("No room:", e); return; }
    made.stands(spots);
    made.onStrike = (hard) => { if (sound.current) chip(hard); };
    made.dress({ colours: coloursNow(), tint: [] });
    const looks = new MutationObserver(() => made.dress({ colours: coloursNow(), tint: [] }));
    looks.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-black", "data-tone", "data-contrast", "data-stone", "style"] });
    const lost = () => { document.documentElement.removeAttribute("data-room"); setScene(null); };
    canvas.current.addEventListener("webglcontextlost", lost);
    document.documentElement.dataset.room = "";
    setScene(made);
    return () => { looks.disconnect(); made.destroy(); lost(); };
  }, [wanted]);
  return (
    <World.Provider value={scene}>
      {wanted && <canvas key="room" ref={canvas} className="room" aria-hidden="true" />}
      {children}
    </World.Provider>
  );
}

/** Looks at the room from there as long as the screen is up. */
export function useView(view: View): void {
  const world = useWorld(), key = JSON.stringify(view), at = useMemo(() => JSON.parse(key) as View, [key]);
  useEffect(() => { world?.go(at); }, [world, at]);
}
