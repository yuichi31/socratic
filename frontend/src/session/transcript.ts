// The lesson as one thread: what the tutor and the student said, which slide they were on, and the quiz
// cards between them. Every layout draws the same thread. Pure; tested in transcript.test.ts.

import type { Assessment, PupilPaper } from "../protocol";

export interface InlineDiagramPayload {
  diagramId: string;
  format: "mermaid" | "svg";
  source: string;
  title: string;
  caption: string;
  slideIndex: number;
}

export interface TranscriptEntry {
  id: string; // `${turn_id}:${role}`, plus ":2", ":3" when something came in between
  /** "aside": a stage direction. "paper": the pupil's quiz, marked. */
  role: "student" | "tutor" | "slide" | "check" | "aside" | "paper";
  text: string;
  interrupted?: boolean;
  diagram?: InlineDiagramPayload;
  slideIndex?: number; // role "slide": the slide arrived at; role "check": the slide it follows
  pupil?: string; // on a tutor entry: said by this pupil, not by the tutor
  paper?: PupilPaper;
  outcome?: Assessment; // on a tutor entry that asked something: how the student's answer was judged
}

export interface TutorTurnParts {
  narration: string;
  question: string | null;
}

const SENTENCE_END = /[.!?]+["')\]]*(?=\s+|$)/g;
const ABBREVIATIONS = new Set([
  "e.g.",
  "i.e.",
  "etc.",
  "vs.",
  "dr.",
  "mr.",
  "mrs.",
  "ms.",
  "prof.",
  "fig.",
  "approx.",
  "no.",
]);

/** Split prose into complete sentences while keeping abbreviations and decimals intact. */
export function splitSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const out: string[] = [];
  let start = 0;
  SENTENCE_END.lastIndex = 0;
  for (const match of trimmed.matchAll(SENTENCE_END)) {
    const end = (match.index ?? 0) + match[0].length;
    const candidate = trimmed.slice(start, end).trim();
    const lastWord = (candidate.split(/\s+/).pop() ?? "").toLowerCase();
    if (ABBREVIATIONS.has(lastWord) && end < trimmed.length) continue;
    if (candidate) out.push(candidate);
    start = end;
  }
  const rest = trimmed.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * Demarcate a professor turn into slide narration/explanation and a trailing
 * Socratic question (plus any single trailing encouragement sentence like
 * "Take your time."), mirroring backend `asks_question` on the last 2 sentences.
 */
export function splitTutorTurn(text: string): TutorTurnParts {
  const trimmed = text.trim();
  if (!trimmed) return { narration: "", question: null };

  const sentences = splitSentences(trimmed);
  let lastQuestionIdx = -1;
  for (let i = sentences.length - 1; i >= Math.max(0, sentences.length - 2); i--) {
    if (sentences[i].includes("?")) {
      lastQuestionIdx = i;
      break;
    }
  }
  if (lastQuestionIdx === -1) {
    return { narration: trimmed, question: null };
  }

  let questionStart = lastQuestionIdx;
  while (questionStart > 0 && sentences[questionStart - 1].includes("?")) {
    questionStart -= 1;
  }

  const narration = sentences.slice(0, questionStart).join(" ").trim();
  const question = sentences.slice(questionStart).join(" ").trim() || null;
  return { narration, question };
}

/** Add one streamed sentence to the tutor's entry for this turn. If a slide or a diagram arrived in the
 *  middle of the turn, the rest of the reply continues below it in an entry of its own. */
export function appendTutorText(entries: TranscriptEntry[], turnId: string, text: string, pupil?: string): TranscriptEntry[] {
  const id = `${turnId}:tutor`;
  const isOurs = (e: TranscriptEntry) => e.id === id || e.id.startsWith(`${id}:`);
  const last = entries[entries.length - 1];
  if (last && isOurs(last)) return [...entries.slice(0, -1), { ...last, text: `${last.text} ${text}` }];
  const parts = entries.filter(isOurs).length;
  return [...entries, { id: parts ? `${id}:${parts + 1}` : id, role: "tutor", text, ...(pupil && { pupil }) }];
}

/** Replace the tutor's text for this turn with what the student actually heard. */
export function markInterrupted(entries: TranscriptEntry[], turnId: string, heard: string): TranscriptEntry[] {
  const id = `${turnId}:tutor`;
  return entries
    .filter((e) => !e.id.startsWith(`${id}:`))
    .map((e) => (e.id === id ? { ...e, text: heard || "…", interrupted: true } : e));
}

/** Note the slide the lesson is on now. Flipping past slides without talking leaves only the last one. */
export function enterSlide(entries: TranscriptEntry[], slideIndex: number): TranscriptEntry[] {
  const last = entries[entries.length - 1];
  if (last?.role === "slide" && last.slideIndex === slideIndex) return entries;
  const kept = last?.role === "slide" ? entries.slice(0, -1) : entries;
  const latest = [...kept].reverse().find((e) => e.role === "slide");
  if (latest?.slideIndex === slideIndex) return kept;
  return [...kept, { id: `slide:${kept.length}:${slideIndex}`, role: "slide", text: "", slideIndex }];
}

/** Record how an answer was judged on the question it answered. */
export function markOutcome(entries: TranscriptEntry[], turnId: string, outcome: Assessment): TranscriptEntry[] {
  const answer = entries.findIndex((e) => e.id === `${turnId}:student`);
  for (let i = answer - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.role !== "tutor" || e.diagram) continue;
    if (!splitTutorTurn(e.text).question) return entries;
    return entries.map((x, at) => (at === i ? { ...x, outcome } : x));
  }
  return entries;
}

/** The entry whose question the student hasn't responded to yet. Moving to another slide lets it go. */
export function openQuestion(entries: TranscriptEntry[]): TranscriptEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.role === "check" || e.diagram) continue;
    if (e.role !== "tutor" || e.interrupted || e.pupil) return null;
    return splitTutorTurn(e.text).question ? e : null;
  }
  return null;
}

export interface AskedQuestion {
  question: string;
  outcome: Assessment;
}

/** Questions that were answered and judged, in order. */
export function answeredQuestions(entries: TranscriptEntry[]): AskedQuestion[] {
  return entries.flatMap((e) => {
    const question = e.outcome ? splitTutorTurn(e.text).question : null;
    return question && e.outcome ? [{ question, outcome: e.outcome }] : [];
  });
}
