import { describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../settings/schema";
import { shortcutKeys, studyCommands, type CommandContext } from "./commands";

const noop = () => undefined;
const context = (over: Partial<CommandContext> = {}): CommandContext => ({
  layout: "split", tools: DEFAULTS.tools, voice: DEFAULTS.voice, dark: false, canAsk: true, slideIndex: 1, totalSlides: 3, canRedraw: true,
  questionOpen: false, cardOpen: false, explain: noop, quiz: noop, hint: noop, goToSlide: noop, type: noop, open: noop, panel: noop,
  sketchpad: noop, markup: noop, setAdvance: noop, mic: noop, update: noop, settings: noop, finish: noop, leave: noop, ...over,
});
const ids = (over?: Partial<CommandContext>) => studyCommands(context(over)).map((c) => c.id);

describe("lesson commands", () => {
  it("drops a tool that is switched off, and its shortcut", () => {
    const tools = { ...DEFAULTS.tools, sketchpad: false, markup: false, notes: false };
    expect(ids()).toEqual(expect.arrayContaining(["sketch", "markup", "notes"]));
    for (const id of ["sketch", "markup", "notes"]) expect(ids({ tools })).not.toContain(id);
    expect(shortcutKeys(studyCommands(context({ tools }))).w).toBeUndefined();
  });

  it("offers a hint only while a question is open, and nothing that needs the tutor without a key", () => {
    expect(ids()).not.toContain("hint");
    expect(ids({ questionOpen: true })).toContain("hint");
    for (const id of ["explain", "quiz", "add", "redraw"]) expect(ids({ canAsk: false })).not.toContain(id);
  });

  it("leaves number keys to an open quiz card", () => {
    const update = vi.fn();
    shortcutKeys(studyCommands(context({ update })))["2"]();
    expect(update).toHaveBeenCalledWith({ layout: "chat" });
    expect(shortcutKeys(studyCommands(context({ cardOpen: true })))["2"]).toBeUndefined();
  });

  it("stops at the first and last slide", () => {
    const goToSlide = vi.fn();
    shortcutKeys(studyCommands(context({ goToSlide }))).ArrowRight();
    expect(goToSlide).toHaveBeenCalledWith(2);
    expect(ids({ slideIndex: 2 })).not.toContain("next");
    expect(ids({ slideIndex: 0 })).not.toContain("back");
  });

  it("gives every shortcut to one command only", () => {
    const keys = studyCommands(context({ questionOpen: true })).flatMap((c) => c.keys ?? []);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
