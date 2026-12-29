// The opening: the first time the app is opened in a tab it takes two seconds to come together. Any key or press skips
// it, a setting switches it off, and nothing waits for it: the topics load meanwhile.

import { useCallback, useEffect, useState } from "react";
import { useSettings } from "../settings/SettingsContext";
import { lessMotion } from "./motion";

const SEEN = "socratic:opened";
const FORMS_MS = 1850; // the sculpture comes together in the middle of the screen
const GOES_MS = 1100; // and takes its place, as the rest comes in

export type Opening = "forming" | "going" | null;

let seen = false; // where storage is not allowed, once per page
const first = () => {
  if (seen || lessMotion() || document.hidden) return false;
  try { return sessionStorage.getItem(SEEN) === null; } catch { return true; }
};

export function useOpening(): Opening {
  const { opening, sculptures } = useSettings().settings.look, wanted = opening && sculptures;
  const [at, setAt] = useState<Opening>(() => (wanted && first() ? "forming" : null));
  const go = useCallback(() => setAt((was) => (was === "forming" ? "going" : was)), []);
  useEffect(() => {
    seen = true;
    try { sessionStorage.setItem(SEEN, "1"); } catch { /* `seen` will do */ }
  }, []);
  useEffect(() => {
    if (!at) return;
    const next = window.setTimeout(() => setAt(at === "forming" ? "going" : null), at === "forming" ? FORMS_MS : GOES_MS);
    if (at === "forming") { window.addEventListener("pointerdown", go); window.addEventListener("keydown", go); }
    return () => { window.clearTimeout(next); window.removeEventListener("pointerdown", go); window.removeEventListener("keydown", go); };
  }, [at, go]);
  return at;
}
