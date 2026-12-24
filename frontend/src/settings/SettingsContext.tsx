// Holds the settings, saves every change, and applies the look to the document.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { moveTo } from "../ui/motion";
import { DEFAULTS, load, merge, save, type Settings, type SettingsPatch } from "./schema";

interface SettingsApi {
  settings: Settings;
  /** Merge a change into the settings, e.g. update({ voice: { rate: 1.5 } }). */
  update: (patch: SettingsPatch) => void;
  replace: (next: Settings) => void;
  dark: boolean;
}

const Context = createContext<SettingsApi>({
  settings: DEFAULTS, update: () => undefined, replace: () => undefined, dark: false,
});

export const useSettings = () => useContext(Context);

const DARK_QUERY = "(prefers-color-scheme: dark)";

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia(DARK_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const onChange = () => setDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return dark;
}

function readStore(): Settings {
  try {
    return load(window.localStorage);
  } catch {
    return DEFAULTS;
  }
}

function writeStore(settings: Settings) {
  try {
    save(window.localStorage, settings);
  } catch {
    /* storage blocked: keep going without saving */
  }
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(readStore);
  const systemDark = useSystemDark();
  const { theme, ink, reading, textSize, calm } = settings.look;
  const dark = theme === "dark" || (theme === "system" && systemDark);

  // A new layout or theme is shown as one move; every other setting just changes.
  const latest = useRef(settings);
  const apply = useCallback((next: Settings) => {
    const was = latest.current;
    latest.current = next;
    writeStore(next);
    const change = () => setSettings(next);
    if (was.onboarded !== next.onboarded) moveTo("home", change);
    else if (was.layout !== next.layout) moveTo("layout", change);
    else if (was.look.theme !== next.look.theme || was.look.ink !== next.look.ink) moveTo("look", change);
    else change();
  }, []);
  const replace = apply;
  const update = useCallback((patch: SettingsPatch) => apply(merge(latest.current, patch)), [apply]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    root.dataset.ink = ink;
    root.dataset.reading = reading;
    root.dataset.size = textSize;
    root.toggleAttribute("data-calm", calm);
  }, [dark, ink, reading, textSize, calm]);

  const value = useMemo(() => ({ settings, update, replace, dark }), [settings, update, replace, dark]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
