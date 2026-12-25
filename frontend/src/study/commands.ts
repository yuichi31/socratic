// Everything the student can do in a lesson, as one list. The command palette shows it and the single-key
// shortcuts come from it, so a tool that is switched off disappears from both.

import type { Settings, SettingsPatch, StudyLayout } from "../settings/schema";
import { LAYOUTS } from "../settings/SettingsSheet";
import type { Command } from "./CommandPalette";

/** The pupil's name before it has said it (backend/agents/pupil.py). */
export const PUPIL = "Pip";

export type Modal = "slides" | "add" | "redraw" | "download" | "rename" | "palette" | "finish" | "review";
export type Panel = "outline" | "notes" | "assignment";

export interface CommandContext {
  layout: StudyLayout;
  tools: Settings["tools"];
  voice: Settings["voice"];
  dark: boolean;
  canAsk: boolean;
  slideIndex: number;
  totalSlides: number;
  canRedraw: boolean;
  questionOpen: boolean;
  /** A quiz card is open: number keys answer it, so they don't switch layouts. */
  cardOpen: boolean;
  explain: () => void;
  quiz: () => void;
  /** Swap seats; missing while that is going on. */
  teach?: () => void;
  hint: () => void;
  goToSlide: (index: number) => void;
  type: () => void;
  open: (modal: Modal) => void;
  panel: (panel: Panel) => void;
  sketchpad: () => void;
  markup: () => void;
  setAdvance: (on: boolean) => void;
  mic: () => void;
  update: (patch: SettingsPatch) => void;
  settings: () => void;
  finish: () => void;
  leave: () => void;
}

export function studyCommands(c: CommandContext): Command[] {
  const list: (Command | false)[] = [
    c.canAsk && { id: "explain", label: "Explain this slide", keys: "E", run: c.explain },
    c.canAsk && { id: "quiz", label: "Quiz me on this slide", keys: "Q", also: "test question check", run: c.quiz },
    c.teach !== undefined && { id: "teach", label: `Teach it to ${PUPIL}`, keys: "T", also: "swap seats explain pupil student protege", run: c.teach },
    c.canAsk && c.questionOpen && { id: "hint", label: "Give me a hint", keys: "H", run: c.hint },
    c.slideIndex < c.totalSlides - 1 && { id: "next", label: "Next slide", keys: "→", run: () => c.goToSlide(c.slideIndex + 1) },
    c.slideIndex > 0 && { id: "back", label: "Previous slide", keys: "←", run: () => c.goToSlide(c.slideIndex - 1) },
    { id: "slides", label: "All slides", keys: "G", also: "grid overview jump", run: () => c.open("slides") },
    { id: "type", label: "Type a message", keys: "/", run: c.type },
    c.tools.outline && { id: "outline", label: "Outline", keys: "O", also: "chapters progress gaps misconceptions exam", run: () => c.panel("outline") },
    c.tools.notes && { id: "notes", label: "Notes", keys: "N", run: () => c.panel("notes") },
    c.tools.sketchpad && { id: "sketch", label: "Sketchpad", keys: "W", also: "whiteboard draw", run: c.sketchpad },
    c.tools.markup && c.layout !== "chat" && { id: "markup", label: "Draw on this slide", keys: "A", also: "annotate pen highlight", run: c.markup },
    ...LAYOUTS.map((l, i) => c.layout !== l.id && ({ id: `layout-${l.id}`, label: `Layout: ${l.label.toLowerCase()}`, keys: c.cardOpen ? undefined : String(i + 1), also: "view", run: () => c.update({ layout: l.id }) })),
    { id: "advance", label: c.voice.advance ? "Stop moving on by itself" : "Move on by itself", keys: "L", also: "auto flip lecture", run: () => c.setAdvance(!c.voice.advance) },
    { id: "speak", label: c.voice.speak ? "Mute the tutor" : "Let the tutor speak", keys: "S", also: "voice sound audio", run: () => c.update({ voice: { speak: !c.voice.speak } }) },
    c.voice.input === "handsfree" && { id: "mic", label: "Microphone on or off", keys: "M", run: c.mic },
    c.canAsk && { id: "add", label: "Add a slide after this one", also: "extra example", run: () => c.open("add") },
    c.canAsk && c.canRedraw && { id: "redraw", label: "Redraw this slide", also: "redo", run: () => c.open("redraw") },
    { id: "download", label: "Download", also: "export pdf anki notes save", run: () => c.open("download") },
    { id: "theme", label: c.dark ? "Light theme" : "Dark theme", keys: "D", run: () => c.update({ look: { theme: c.dark ? "light" : "dark" } }) },
    { id: "settings", label: "Settings", keys: ",", also: "preferences customize", run: c.settings },
    { id: "rename", label: "Rename this topic", run: () => c.open("rename") },
    { id: "finish", label: "Finish for now", also: "end summary stop", run: c.finish },
    { id: "home", label: "All topics", also: "library back leave", run: c.leave },
  ];
  return list.filter((command): command is Command => Boolean(command));
}

const ARROWS: Record<string, string> = { "→": "ArrowRight", "←": "ArrowLeft" };

/** Key (as KeyboardEvent.key, lower case for letters) to what it does. */
export function shortcutKeys(commands: Command[]): Record<string, () => void> {
  return Object.fromEntries(commands.filter((c) => c.keys).map((c) => [ARROWS[c.keys!] ?? c.keys!.toLowerCase(), c.run]));
}
