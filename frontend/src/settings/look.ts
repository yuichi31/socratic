// How the app looks: what can be changed, the ready-made looks, and how a look reaches the page. Pure apart from
// `wear`, which writes it on :root as data attributes; styles/tokens.css does the rest.

import { GREAT, isShape, KINDS, NOBODY } from "../world/shapes";
import { TURNS, type Turns } from "../world/turning";

export const TONES = ["auto", "warm", "rose", "green", "cool", "neutral"] as const;
export const CONTRASTS = ["soft", "normal", "high"] as const;
export const LETTERS = ["crisp", "soft", "mono"] as const;
export const READING = ["sans", "serif", "legible"] as const;
export const SIZES = ["s", "m", "l", "xl"] as const;
export const SPACINGS = ["compact", "regular", "roomy"] as const;
export const CORNERS = ["round", "soft", "square"] as const;
export const STONES = ["auto", "marble", "sandstone", "terracotta", "slate", "obsidian", "jade", "amethyst"] as const;
/** Light goes through these. */
export const GLASS: readonly string[] = ["obsidian", "jade", "amethyst"];
export const MOTIONS = ["off", "quick", "smooth"] as const;

export interface Look {
  theme: "system" | "light" | "dark";
  /** Dark means black, not dark grey. */
  black: boolean;
  /** The one colour, as #rrggbb: the sun, the light in the stone, the seams, and where you are. */
  signal: string;
  /** Of the paper. Auto: a breath of the colour. */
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
  /** The room and all that stands in it. Without it every screen is flat. */
  sculptures: boolean;
  /** Who the big one is, by its id in world/shapes.ts, or "none". */
  figure: string;
  /** What topics get by themselves. */
  shapes: (typeof KINDS)[number];
  /** The shapes that were picked for a topic, by its id. */
  own: Readonly<Record<string, string>>;
  /** How far one turns while the pointer is on it. */
  turns: Turns;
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
  { name: "Ember", value: "#f0785a" }, { name: "Moon", value: "#d3d8e2" },
] as const;

export const DEFAULT_LOOK: Look = {
  theme: "system", black: false, signal: SIGNALS[0].value, tone: "auto", contrast: "normal", letters: "crisp", reading: "sans", textSize: "m",
  spacing: "regular", corners: "round", motion: "smooth", numbers: false, status: false, sculptures: true, figure: "philosopher", shapes: "forms", own: {}, turns: "round", stone: "auto", opening: true, sounds: true,
};

/** What a ready-made look decides. Text size, motion, what is on screen and your sculptures stay as they are. */
const NOT_TASTE = ["textSize", "motion", "numbers", "status", "sculptures", "figure", "shapes", "own", "turns", "stone", "opening", "sounds"] as const;
type Taste = Omit<Look, (typeof NOT_TASTE)[number]>;
export interface ReadyLook { id: string; name: string; look: Taste }

const taste = (id: string, name: string, change: Partial<Taste>): ReadyLook => {
  const base = Object.fromEntries(Object.entries(DEFAULT_LOOK).filter(([key]) => !(NOT_TASTE as readonly string[]).includes(key))) as Taste;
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

/** Which way a colour leans: its hue in oklch, in degrees, or null for a grey. */
export function hueOf(hex: string): number | null {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return Math.hypot(a, c) < 0.008 ? null : Math.round((Math.atan2(c, a) * 180) / Math.PI + 360) % 360;
}

/** Green-black ink on anything from ember to lime; berry on rose; otherwise ink of the same hue. */
const inkFor = (hue: number): number => (hue >= 20 && hue <= 120 ? 172 : hue >= 330 || hue < 20 ? 340 : hue);

const INK = "#000000", PAPER = "#ffffff";
/** Text on the signal: whichever of dark and light reads better. */
export const onSignal = (hex: string): string => ((luminance(hex) + 0.05) / (luminance(INK) + 0.05) >= 1.05 / (luminance(hex) + 0.05) ? INK : PAPER);

export function wear(root: HTMLElement, look: Look, dark: boolean): void {
  root.dataset.theme = dark ? "dark" : "light";
  root.toggleAttribute("data-black", look.black);
  root.toggleAttribute("data-calm", look.motion === "off");
  for (const key of ["tone", "contrast", "letters", "reading", "spacing", "corners", "motion"] as const) root.dataset[key] = look[key];
  const hue = hueOf(look.signal);
  if (look.tone === "auto" && hue === null) root.dataset.tone = "neutral";
  root.dataset.leans = hue !== null && hue > 200 && hue < 330 ? "cold" : "warm";
  root.style.setProperty("--signal-h", String(hue ?? 0));
  root.style.setProperty("--ink-for", String(inkFor(hue ?? 0)));
  root.dataset.stone = look.stone === "auto" ? (dark ? "obsidian" : "marble") : look.stone;
  root.dataset.size = look.textSize;
  root.style.setProperty("--signal", look.signal);
  root.style.setProperty("--on-signal", onSignal(look.signal));
}

const oneOf = <T,>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

const MOST_OWN = 300; // topics that are gone leave theirs behind

/** A look from untrusted JSON, including one saved before this look existed (`calm`). */
export function cleanLook(raw: unknown): Look {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, d = DEFAULT_LOOK;
  return {
    theme: oneOf(r.theme, ["system", "light", "dark"] as const, d.theme),
    black: bool(r.black, d.black),
    signal: isColour(r.signal) ? r.signal.toLowerCase() : d.signal,
    tone: !("figure" in r) && r.tone === "warm" ? d.tone : oneOf(r.tone, TONES, d.tone), // warm was how it came, not a choice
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
    figure: oneOf(r.figure, [NOBODY, ...GREAT.map((g) => g.id)], d.figure),
    shapes: oneOf(r.shapes, KINDS, d.shapes),
    own: Object.fromEntries(Object.entries(r.own && typeof r.own === "object" ? r.own : {}).filter(([, shape]) => isShape(shape)).slice(-MOST_OWN)),
    turns: oneOf(r.turns, TURNS, d.turns),
    stone: oneOf(r.stone, STONES, d.stone),
    opening: bool(r.opening, d.opening),
    sounds: bool(r.sounds, d.sounds),
  };
}
