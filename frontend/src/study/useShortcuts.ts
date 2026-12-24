// Single-key shortcuts and hold-Space-to-talk. Off while typing, in dialogs, and for tools that are hidden.

import { useEffect, useRef } from "react";
import { isTyping } from "../ui/controls";

export interface Shortcuts {
  keys: Record<string, (() => void) | undefined>;
  /** Hold Space to talk; undefined when voice input is off. */
  talk?: { start: () => void; stop: () => void; cancel: () => void; held: () => boolean };
  onEscape: () => void;
  onPalette: () => void;
  /** Nothing but Escape and the palette works, e.g. while drawing. */
  blocked: boolean;
}

export function useShortcuts(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;

  useEffect(() => {
    const inDialog = () => document.querySelector(".scrim:not(.leaving)") !== null;
    const isSpace = (e: KeyboardEvent) => e.code === "Space" || e.key === " ";

    const onKeyDown = (e: KeyboardEvent) => {
      const s = latest.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!inDialog()) s.onPalette();
        return;
      }
      if (inDialog()) return;
      if (e.key === "Escape") {
        if (s.talk?.held()) s.talk.cancel();
        else s.onEscape();
        return;
      }
      // An empty message box has no use for the arrow keys, so they still turn slides.
      const idleBox = e.target instanceof HTMLTextAreaElement && e.target.value === "" && (e.key === "ArrowLeft" || e.key === "ArrowRight");
      if ((isTyping(e.target) && !idleBox) || e.metaKey || e.ctrlKey || e.altKey || s.blocked) return;
      if (isSpace(e)) {
        if (!s.talk) return;
        e.preventDefault(); // also keeps Space from pressing a focused button
        if (!e.repeat) s.talk.start();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (e.key.startsWith("Arrow") && target?.closest('[role="radiogroup"], [role="menu"], .thread')) {
        if (e.key === "ArrowUp" || e.key === "ArrowDown" || !target.closest(".thread")) return;
      }
      const action = s.keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const { talk } = latest.current;
      if (isSpace(e) && talk?.held()) {
        e.preventDefault();
        talk.stop();
      }
    };
    const onBlur = () => {
      const { talk } = latest.current;
      if (talk?.held()) talk.cancel();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
