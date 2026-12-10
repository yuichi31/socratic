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
