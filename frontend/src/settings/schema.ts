// Everything the student can change about the app, in one object. Pure: no React, no DOM.
//
// Adding a setting: add it to Settings and DEFAULTS, clean it in `sanitize`, and give it a row in
// SettingsSheet.tsx. If the server has to act on it, map it in `serverPreferences`.
//
// Stored as one JSON value in localStorage. The keys the app used before (one per preference) are read
// once, so nobody loses the voice or speed they had chosen.

import type { LectureLength, Depth } from "../api";
import type { ServerPreferences } from "../protocol";

export type StudyLayout = "split" | "chat" | "slides";
export type QuizPlace = "chat" | "chapter" | "off";
export type QuizKind = "mcq" | "short_answer" | "mixed";
export type VoiceInput = "hold" | "handsfree" | "off";

export interface Settings {
  onboarded: boolean;
  layout: StudyLayout;
  /** Width of the slide side in the split layout, in percent. */
  splitPct: number;

  tutor: {
    /** Two or three questions before a lecture is built, to find where to start. */
    askFirst: boolean;
    questioning: "explain" | "balanced" | "ask";
    /** Tries on one question before the tutor explains the answer. */
    patience: 1 | 2 | 3 | 4;
    length: "brief" | "normal" | "detailed";
    about: string;
  };

  quizzes: {
    where: QuizPlace;
    /** In the chat: a question after this many taught slides. */
    every: 1 | 2 | 3 | 5;
    kind: QuizKind;
  };

  voice: {
    /** The tutor speaks its replies. Off: text only, and no speech is generated. */
    speak: boolean;
    name: string;
    rate: number;
    input: VoiceInput;
    /** Explain each slide on arrival. */
    narrate: boolean;
    /** Move to the next slide when the explanation ends. */
    advance: boolean;
  };

  tools: {
    outline: boolean;
    notes: boolean;
    /** The tutor writes notes while you talk. */
    autoNotes: boolean;
    /** Note lines under the slide, not only in the Notes panel. */
    notesUnderSlide: boolean;
    sketchpad: boolean;
    /** Draw on top of slides. */
    markup: boolean;
    /** The tutor points at things by drawing on the slide. */
    tutorMarks: boolean;
    diagrams: boolean;
    factChecks: boolean;
    reviewCards: boolean;
    /** Plan a goal as a tree of skills, from the home screen. */
    skillTrees: boolean;
    /** Teach a pupil who then sits a quiz. */
    pupil: boolean;
    cost: boolean;
  };

  look: {
    theme: "system" | "light" | "dark";
    ink: "blue" | "green" | "plum" | "graphite";
    reading: "serif" | "sans" | "legible";
    textSize: "s" | "m" | "l" | "xl";
    calm: boolean; // no animation
  };

  lecture: { length: LectureLength; depth: Depth };

  /** The knowledge map: flat or in 3D, free to turn or held at the angle it was frozen at, with the skill trees on it. */
  map: { view: "2d" | "3d"; frozen: boolean; yaw: number; tilt: number; trees: boolean };
}

export const DEFAULTS: Settings = {
  onboarded: false,
  layout: "split",
  splitPct: 60,
  tutor: { askFirst: true, questioning: "balanced", patience: 2, length: "normal", about: "" },
  quizzes: { where: "chat", every: 3, kind: "mcq" },
  voice: { speak: true, name: "Orus", rate: 1.2, input: "hold", narrate: false, advance: false },
  tools: {
    outline: true, notes: true, autoNotes: true, notesUnderSlide: false, sketchpad: true, markup: true,
    tutorMarks: true, diagrams: true, factChecks: true, reviewCards: true, skillTrees: true, pupil: true, cost: false,
  },
  look: { theme: "system", ink: "blue", reading: "serif", textSize: "m", calm: false },
  lecture: { length: "medium", depth: "intuition" },
  map: { view: "3d", frozen: false, yaw: -0.38, tilt: 0.8, trees: true },
};

export const SPLIT_MIN = 40;
export const SPLIT_MAX = 74;
export const RATE_MIN = 0.75;
export const RATE_MAX = 2;
export const ABOUT_MAX = 600; // backend/state/models.py MAX_ABOUT_CHARS

export const VOICES = [
  { id: "Orus", label: "Orus", hint: "crisp" },
  { id: "Charon", label: "Charon", hint: "calm" },
  { id: "Sadaltager", label: "Sadaltager", hint: "deep" },
  { id: "Puck", label: "Puck", hint: "upbeat" },
  { id: "Fenrir", label: "Fenrir", hint: "lively" },
  { id: "Kore", label: "Kore", hint: "clear, higher" },
] as const;

/** A change to some settings; nested groups are merged, not replaced. */
export type SettingsPatch = {
  [K in keyof Settings]?: Settings[K] extends object ? Partial<Settings[K]> : Settings[K];
};

export function merge(base: Settings, patch: SettingsPatch): Settings {
  const next = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = (base as unknown as Record<string, unknown>)[key];
    next[key] =
      value !== null && typeof value === "object" && typeof current === "object"
        ? { ...(current as object), ...(value as object) }
        : value;
  }
  return next as unknown as Settings;
}

// --- presets: whole ways of working, each a patch over the defaults ----------------------------------

export type PresetId = "seminar" | "chat" | "lecture" | "drill";

export interface Preset {
  id: PresetId;
  name: string;
  summary: string;
  patch: SettingsPatch;
}

export const PRESETS: readonly Preset[] = [
  {
    id: "seminar",
    name: "Seminar",
    summary: "Slides beside a conversation, and a quick question now and then.",
    patch: {
      layout: "split",
      tutor: { questioning: "balanced", patience: 2, length: "normal" },
      quizzes: { where: "chat", every: 3, kind: "mcq" },
      voice: { speak: true, input: "hold", narrate: false, advance: false },
      tools: { sketchpad: true, markup: true },
    },
  },
  {
    id: "chat",
    name: "Conversation",
    summary: "One written thread, with slides and quiz cards inside it.",
    patch: {
      layout: "chat",
      tutor: { questioning: "ask", patience: 2, length: "normal" },
      quizzes: { where: "chat", every: 2, kind: "mixed" },
      voice: { speak: false, input: "off", narrate: true, advance: false },
      tools: { sketchpad: false, markup: false },
    },
  },
  {
    id: "lecture",
    name: "Lecture",
    summary: "Sit back while the tutor talks. A quiz after each chapter.",
    patch: {
      layout: "slides",
      tutor: { questioning: "explain", patience: 2, length: "normal" },
      quizzes: { where: "chapter", every: 3, kind: "mcq" },
      voice: { speak: true, input: "hold", narrate: true, advance: true },
      tools: { sketchpad: false, markup: false },
    },
  },
  {
    id: "drill",
    name: "Drill",
    summary: "A question on every slide, and more tries before you get the answer.",
    patch: {
      layout: "chat",
      tutor: { questioning: "ask", patience: 3, length: "brief" },
      quizzes: { where: "chat", every: 1, kind: "mixed" },
      voice: { speak: false, input: "hold", narrate: true, advance: false },
      tools: { sketchpad: false, markup: false },
    },
  },
];

export const applyPreset = (settings: Settings, preset: Preset): Settings => merge(settings, preset.patch);

/** The preset the settings currently match, or null once something in it was changed by hand. */
export function activePreset(settings: Settings): PresetId | null {
  const matches = (value: unknown, wanted: unknown): boolean =>
    wanted !== null && typeof wanted === "object"
      ? Object.entries(wanted).every(([k, v]) => matches((value as Record<string, unknown>)[k], v))
      : value === wanted;
  return PRESETS.find((p) => matches(settings, p.patch))?.id ?? null;
}

// --- what the server needs to know ------------------------------------------------------------------

export function serverPreferences(s: Settings): ServerPreferences {
  return {
    auto_flip: s.voice.advance,
    speak: s.voice.speak,
    recaps: s.quizzes.where === "chapter",
    style: {
      questioning: s.tutor.questioning,
      patience: s.tutor.patience,
      length: s.tutor.length,
      about: s.tutor.about.trim(),
      slide_marks: s.tools.tutorMarks,
      diagrams: s.tools.diagrams,
      fact_checks: s.tools.factChecks,
    },
  };
}

// --- loading, cleaning, saving -----------------------------------------------------------------------

export const STORAGE_KEY = "socratic:settings";

type Store = Pick<Storage, "getItem" | "setItem">;

const oneOf = <T,>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const between = (value: unknown, least: number, most: number, fallback: number): number => (typeof value === "number" && value >= least && value <= most ? value : fallback);
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
const within = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** Settings from untrusted JSON: anything missing or out of range falls back to its default. */
export function sanitize(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const { tutor = {}, quizzes = {}, voice = {}, tools = {}, look = {}, lecture = {}, map = {} } = r;
  const d = DEFAULTS;
  const cleanTools = Object.fromEntries(
    Object.entries(d.tools).map(([key, fallback]) => [key, bool(tools?.[key], fallback)]),
  ) as unknown as Settings["tools"];
  return {
    onboarded: bool(r.onboarded, d.onboarded),
    layout: oneOf(r.layout, ["split", "chat", "slides"] as const, d.layout),
    splitPct: within(r.splitPct, SPLIT_MIN, SPLIT_MAX, d.splitPct),
    tutor: {
      askFirst: bool(tutor?.askFirst, d.tutor.askFirst),
      questioning: oneOf(tutor?.questioning, ["explain", "balanced", "ask"] as const, d.tutor.questioning),
      patience: oneOf(tutor?.patience, [1, 2, 3, 4] as const, d.tutor.patience),
      length: oneOf(tutor?.length, ["brief", "normal", "detailed"] as const, d.tutor.length),
      about: typeof tutor?.about === "string" ? tutor.about.slice(0, ABOUT_MAX) : d.tutor.about,
    },
    quizzes: {
      where: oneOf(quizzes?.where, ["chat", "chapter", "off"] as const, d.quizzes.where),
      every: oneOf(quizzes?.every, [1, 2, 3, 5] as const, d.quizzes.every),
      kind: oneOf(quizzes?.kind, ["mcq", "short_answer", "mixed"] as const, d.quizzes.kind),
    },
    voice: {
      speak: bool(voice?.speak, d.voice.speak),
      name: oneOf(voice?.name, VOICES.map((v) => v.id), d.voice.name as (typeof VOICES)[number]["id"]),
      rate: within(voice?.rate, RATE_MIN, RATE_MAX, d.voice.rate),
      input: oneOf(voice?.input, ["hold", "handsfree", "off"] as const, d.voice.input),
      narrate: bool(voice?.narrate, d.voice.narrate),
      advance: bool(voice?.advance, d.voice.advance),
    },
    tools: cleanTools,
    look: {
      theme: oneOf(look?.theme, ["system", "light", "dark"] as const, d.look.theme),
      ink: oneOf(look?.ink, ["blue", "green", "plum", "graphite"] as const, d.look.ink),
      reading: oneOf(look?.reading, ["serif", "sans", "legible"] as const, d.look.reading),
      textSize: oneOf(look?.textSize, ["s", "m", "l", "xl"] as const, d.look.textSize),
      calm: bool(look?.calm, d.look.calm),
    },
    lecture: {
      length: oneOf(lecture?.length, ["short", "medium", "long"] as const, d.lecture.length),
      depth: oneOf(lecture?.depth, ["intuition", "implementation", "math"] as const, d.lecture.depth),
    },
    map: {
      view: oneOf(map?.view, ["2d", "3d"] as const, d.map.view),
      frozen: bool(map?.frozen, d.map.frozen),
      yaw: between(map?.yaw, -100, 100, d.map.yaw),
      tilt: between(map?.tilt, 0, 1, d.map.tilt),
      trees: bool(map?.trees, d.map.trees),
    },
  };
}

/** The one-key-per-preference values the app stored before this file existed. */
function fromOldKeys(store: Store): SettingsPatch {
  const get = (key: string) => store.getItem(`socratic:${key}`);
  const patch: SettingsPatch = {};
  const voice: Partial<Settings["voice"]> = {};
  const rate = Number(get("playbackRate"));
  if (rate) voice.rate = rate;
  const name = get("voice");
  if (name) voice.name = name;
  if (get("autoNarrate") !== null) voice.narrate = get("autoNarrate") === "1";
  if (get("autoFlip") !== null) voice.advance = get("autoFlip") === "1";
  if (Object.keys(voice).length) patch.voice = voice;
  if (get("darkChat") === "1") patch.look = { theme: "dark" };
  const split = Number(get("splitPct"));
  if (split) patch.splitPct = split;
  return patch;
}

export function load(store: Store): Settings {
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (raw) return sanitize(JSON.parse(raw));
    return sanitize(merge(DEFAULTS, fromOldKeys(store)));
  } catch {
    return DEFAULTS;
  }
}

export function save(store: Store, settings: Settings): void {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be full or blocked: the settings still apply to this visit */
  }
}
