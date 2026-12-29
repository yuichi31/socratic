// How the app looks: what can be changed, the ready-made looks, and how a look reaches the page. Pure apart from
// `wear`, which writes it on :root as data attributes; styles/tokens.css does the rest.

export const TONES = ["warm", "rose", "green", "cool", "neutral"] as const;
export const CONTRASTS = ["soft", "normal", "high"] as const;
export const LETTERS = ["crisp", "soft", "mono"] as const;
export const READING = ["sans", "serif", "legible"] as const;
export const SIZES = ["s", "m", "l", "xl"] as const;
export const SPACINGS = ["compact", "regular", "roomy"] as const;
export const CORNERS = ["round", "soft", "square"] as const;
export const STONES = ["auto", "marble", "obsidian"] as const;
export const MOTIONS = ["off", "quick", "smooth"] as const;

export interface Look {
  theme: "system" | "light" | "dark";
  /** Dark means black, not dark grey. */
  black: boolean;
  /** The one colour, as #rrggbb. */
  signal: string;
  tone: (typeof TONES)[number];
  contrast: (typeof CONTRASTS)[number];
  /** Of the interface. */
  letters: (typeof LETTERS)[number];
  /** Of the lesson text. */
  reading: (typeof READING)[number];
  textSize: (typeof SIZES)[number];
  spacing: (typeof SPACINGS)[number];
  corners: (typeof CORNERS)[number];
  motion: (typeof MOTIONS)[number];
  /** References in the margin of a lesson: 3a, 3b. */
  numbers: boolean;
  /** The bar along the bottom with where you are and the keys that work here. */
  status: boolean;
  /** The stone: home, the lesson, waiting, finishing. */
  sculptures: boolean;
  /** What they are cut from. Auto: marble by day, obsidian by night. */
  stone: (typeof STONES)[number];
  /** Two seconds of it when the app opens. */
  opening: boolean;
  /** Stone that breaks off is heard. */
  sounds: boolean;
}

export const SIGNALS = [
  { name: "Honey", value: "#f6c768" }, { name: "Apricot", value: "#f8b28a" }, { name: "Rose", value: "#f2a8b3" }, { name: "Lilac", value: "#c8b8f0" },
  { name: "Sky", value: "#a9cdf3" }, { name: "Mint", value: "#a3dbc0" }, { name: "Lime", value: "#d2df80" }, { name: "Marker", value: "#ffb224" },
] as const;

export const DEFAULT_LOOK: Look = {
  theme: "system", black: false, signal: SIGNALS[0].value, tone: "warm", contrast: "normal", letters: "crisp", reading: "sans", textSize: "m",
  spacing: "regular", corners: "round", motion: "smooth", numbers: false, status: false, sculptures: true, stone: "auto", opening: true, sounds: true,
};

/** What a ready-made look decides. Text size, motion and what is on screen stay as they are: they aren't taste. */
type Taste = Omit<Look, "textSize" | "motion" | "numbers" | "status" | "sculptures" | "stone" | "opening" | "sounds">;
export interface ReadyLook { id: string; name: string; look: Taste }

const taste = (id: string, name: string, change: Partial<Taste>): ReadyLook => {
  const { textSize: _size, motion: _motion, numbers: _numbers, status: _status, sculptures: _sculptures, stone: _stone, opening: _opening, sounds: _sounds, ...base } = DEFAULT_LOOK;
  return { id, name, look: { ...base, ...change } };
};

export const READY_LOOKS: readonly ReadyLook[] = [
  taste("oat", "Oat", {}),
  taste("book", "Book", { tone: "rose", signal: "#f2a8b3", reading: "serif", spacing: "roomy" }),
  taste("garden", "Garden", { tone: "green", signal: "#d2df80", corners: "soft" }),
  taste("harbour", "Harbour", { tone: "cool", signal: "#a9cdf3" }),
  taste("midnight", "Midnight", { theme: "dark", black: true, tone: "cool", signal: "#c8b8f0" }),
  taste("bench", "Bench", { tone: "neutral", contrast: "high", signal: "#ffb224", corners: "square", spacing: "compact" }),
];

export const activeLook = (look: Look): string | null =>
  READY_LOOKS.find((r) => Object.entries(r.look).every(([k, v]) => look[k as keyof Look] === v))?.id ?? null;

const HEX = /^#[0-9a-f]{6}$/i;
export const isColour = (value: unknown): value is string => typeof value === "string" && HEX.test(value);

/** Relative luminance (WCAG) of #rrggbb. */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const INK = "#000000", PAPER = "#ffffff";
/** Text on the signal: whichever of dark and light reads better. */
export const onSignal = (hex: string): string => ((luminance(hex) + 0.05) / (luminance(INK) + 0.05) >= 1.05 / (luminance(hex) + 0.05) ? INK : PAPER);

export function wear(root: HTMLElement, look: Look, dark: boolean): void {
  root.dataset.theme = dark ? "dark" : "light";
  root.toggleAttribute("data-black", look.black);
  root.toggleAttribute("data-calm", look.motion === "off");
  for (const key of ["tone", "contrast", "letters", "reading", "spacing", "corners", "motion"] as const) root.dataset[key] = look[key];
  root.dataset.stone = look.stone === "auto" ? (dark ? "obsidian" : "marble") : look.stone;
  root.dataset.size = look.textSize;
  root.style.setProperty("--signal", look.signal);
  root.style.setProperty("--on-signal", onSignal(look.signal));
}

const oneOf = <T,>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

/** A look from untrusted JSON, including one saved before this look existed (`calm`). */
export function cleanLook(raw: unknown): Look {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, d = DEFAULT_LOOK;
  return {
    theme: oneOf(r.theme, ["system", "light", "dark"] as const, d.theme),
    black: bool(r.black, d.black),
    signal: isColour(r.signal) ? r.signal.toLowerCase() : d.signal,
    tone: oneOf(r.tone, TONES, d.tone),
    contrast: oneOf(r.contrast, CONTRASTS, d.contrast),
    letters: oneOf(r.letters, LETTERS, d.letters),
    reading: "ink" in r && r.reading === "serif" ? d.reading : oneOf(r.reading, READING, d.reading), // the old default, not a choice
    textSize: oneOf(r.textSize, SIZES, d.textSize),
    spacing: oneOf(r.spacing, SPACINGS, d.spacing),
    corners: oneOf(r.corners, CORNERS, d.corners),
    motion: r.calm === true ? "off" : oneOf(r.motion, MOTIONS, d.motion),
    numbers: bool(r.numbers, d.numbers),
    status: bool(r.status, d.status),
    sculptures: bool(r.sculptures, d.sculptures),
    stone: oneOf(r.stone, STONES, d.stone),
    opening: bool(r.opening, d.opening),
    sounds: bool(r.sounds, d.sounds),
  };
}
