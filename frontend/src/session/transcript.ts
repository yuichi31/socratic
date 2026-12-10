// Transcript state updates. Pure; tested in transcript.test.ts.

export interface InlineDiagramPayload {
  diagramId: string;
  format: "mermaid" | "svg";
  source: string;
  title: string;
  caption: string;
  slideIndex: number;
}

export interface TranscriptEntry {
  id: string; // `${turn_id}:${role}`
  role: "student" | "tutor";
  text: string;
  interrupted?: boolean;
  diagram?: InlineDiagramPayload;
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

/** Add one streamed sentence to the tutor's entry for this turn. */
export function appendTutorText(entries: TranscriptEntry[], turnId: string, text: string): TranscriptEntry[] {
  const id = `${turnId}:tutor`;
  const last = entries[entries.length - 1];
  if (last?.id === id) return [...entries.slice(0, -1), { ...last, text: `${last.text} ${text}` }];
  return [...entries, { id, role: "tutor", text }];
}

/** Replace the tutor's text for this turn with what the student actually heard. */
export function markInterrupted(entries: TranscriptEntry[], turnId: string, heard: string): TranscriptEntry[] {
  return entries.map((e) =>
    e.id === `${turnId}:tutor` ? { ...e, text: heard || "…", interrupted: true } : e,
  );
}
