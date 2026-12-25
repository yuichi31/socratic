// A lecture in one file, as the server writes it into the page (backend/authoring/offline.py).

import type { PublicItem } from "../api";
import type { SlideSpec } from "../slides/types";

export interface OfflineSlide {
  headline: string;
  /** What it is drawn from, or a picture of it. */
  spec: SlideSpec | null;
  image: string | null;
  /** What the tutor would say. */
  say: string[];
  ask: string;
  answer: string;
  notes: string[];
  /** Questions from the lesson, with their answers. */
  checks: PublicItem[];
}

export interface OfflineLecture {
  id: string;
  title: string;
  hook: string;
  idea: string;
  before: { concept: string; ask: string; refresher: string }[];
  chapters: { title: string; first: number; last: number }[];
  slides: OfflineSlide[];
}

/** How the student did on each slide's question. */
export type Marks = Record<number, "had" | "missed">;
export interface Progress { at: number; marks: Marks }

/** -1 is the opening, `slides.length` the end. */
export const clampAt = (at: number, lecture: OfflineLecture) => Math.max(-1, Math.min(lecture.slides.length, Math.round(at) || 0));

export function readProgress(lecture: OfflineLecture, stored: string | null): Progress {
  try {
    const p = JSON.parse(stored ?? "") as Partial<Progress>;
    const marks = Object.fromEntries(Object.entries(p.marks ?? {}).filter(([i, m]) => lecture.slides[Number(i)] && (m === "had" || m === "missed"))) as Marks;
    return { at: typeof p.at === "number" ? clampAt(p.at, lecture) : -1, marks };
  } catch {
    return { at: -1, marks: {} };
  }
}

/** Words for a voice: no markup, and formulas only where they read as text. */
export const spoken = (text: string) => text.replace(/\$[^$]*[\\^_{][^$]*\$/g, "this formula").replace(/[$*`]/g, "").trim();
