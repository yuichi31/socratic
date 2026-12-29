// Whether the page is dark right now, for what brings its own two looks. The page itself follows styles/tokens.css.

import { useSyncExternalStore } from "react";

const root = document.documentElement;
function watch(changed: () => void): () => void {
  const seen = new MutationObserver(changed);
  seen.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
}
export const useDark = (): boolean => useSyncExternalStore(watch, () => root.dataset.theme === "dark");
