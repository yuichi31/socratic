// Whether a media query holds, as long as it does.

import { useCallback, useSyncExternalStore } from "react";

export function useMedia(query: string): boolean {
  const watch = useCallback((changed: () => void) => { const list = window.matchMedia(query); list.addEventListener("change", changed); return () => list.removeEventListener("change", changed); }, [query]);
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches);
}
