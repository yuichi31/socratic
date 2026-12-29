// The opening: the first time the app is opened in a tab, the stone breaks open (world/scene.ts) and the page comes in
// after it. A setting switches it off, and nothing waits for it: everything can be used from the start.

import { lessMotion } from "./motion";

const SEEN = "socratic:opened";
let seen = false; // where storage is not allowed, once per page

/** True once per tab. */
export function firstTime(): boolean {
  if (seen || lessMotion() || document.hidden) return false;
  seen = true;
  try {
    if (sessionStorage.getItem(SEEN) !== null) return false;
    sessionStorage.setItem(SEEN, "1");
  } catch { /* `seen` will do */ }
  return true;
}
