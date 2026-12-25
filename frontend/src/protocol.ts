// WebSocket message contract. Mirrors backend/voice/protocol.py, which is the
// source of truth; tests/test_protocol_sync.py fails if the type names drift.

export type TutorMode =
  | "CALIBRATE"
  | "EXPLAIN"
  | "SOCRATIC_PROBE"
  | "WHITEBOARD_CRITIQUE"
  | "ASSIGNMENT_DEBRIEF"
  | "PUPIL";

export type NotesMode = "auto" | "manual";

/** How the tutor teaches this session (backend TutorStyle). */
export interface TutorStyle {
  questioning: "explain" | "balanced" | "ask";
  patience: number;
  length: "brief" | "normal" | "detailed";
  about: string;
  slide_marks: boolean;
  diagrams: boolean;
  fact_checks: boolean;
}

/** The settings the server acts on. Only what is sent changes. */
export interface ServerPreferences {
  auto_flip?: boolean;
  notes_mode?: NotesMode;
  speak?: boolean;
  recaps?: boolean;
  style?: TutorStyle;
}

export type HelpKind = "hint" | "explain";

/** The quiz of the pupil the student taught, marked (backend/agents/pupil.py). */
export interface PupilPaper {
  concept: string;
  belief: string;
  /** The wrong idea it came with is gone. */
  changed: boolean;
  score: number;
  answers: { question: string; answer: string; heard: string; verdict: "correct" | "partial" | "incorrect"; note: string }[];
}
export type Assessment = "correct" | "partial" | "incorrect" | "no_idea";

// client -> server
export type ClientMessage =
  | { type: "utterance"; mime_type: string; data: string }
  | { type: "text"; text: string }
  | { type: "interrupt"; turn_id: string; spoken_ms: number }
  | { type: "slide"; index: number; narrate?: boolean }
  | { type: "start_lecture" }
  | { type: "voice"; voice: string }
  | { type: "whiteboard"; png: string; summary?: string | null }
  | { type: "mode"; mode: TutorMode }
  | ({ type: "preferences" } & ServerPreferences)
  | { type: "help"; kind: HelpKind }
  | { type: "debrief"; assignment_id: string }
  | { type: "diagram_rendered"; job_id: string; attempt: number; png?: string | null; error?: string | null }
  | { type: "view_extra"; extra_id: string | null }
  | { type: "explored"; slide_index: number; values: Record<string, number>; reading: string }
  | { type: "guess"; slide_index: number; close: number; summary: string }
  | { type: "pupil"; do: "call" | "quiz" | "leave" };

// server -> client
export type ServerMessage =
  | {
      type: "session";
      session_id: string;
      project_id: string;
      title: string;
      total_slides: number;
      slide_index: number;
      mode: TutorMode;
      voice?: string;
      auto_flip?: boolean;
      notes_mode?: NotesMode;
    }
  | { type: "state"; mode: TutorMode; slide_index: number; probe_attempts: number }
  | { type: "transcript"; turn_id: string; text: string }
  | { type: "sentence"; turn_id: string; seq: number; text: string }
  | { type: "audio"; turn_id: string; seq: number; sample_rate: number; data: string }
  | { type: "turn_end"; turn_id: string; mode: TutorMode; probe_attempts: number; tool_calls: string[]; assessment?: Assessment | null }
  | { type: "interrupted"; turn_id: string; heard_text: string }
  | { type: "error"; message: string; turn_id?: string | null; fatal: boolean; retry_text?: string | null }
  | { type: "job"; job_id: string; kind: string; status: JobStatus; summary?: string | null; error?: string | null }
  | { type: "diagram_render"; job_id: string; attempt: number; format: DiagramFormat; source: string }
  | {
      type: "diagram";
      job_id: string;
      attempt: number;
      diagram_id: string;
      slide_index: number;
      format: DiagramFormat;
      source: string;
      title: string;
      caption: string;
    }
  | { type: "slide_annotation"; turn_id: string; annotation: SlideAnnotation }
  | { type: "extra_slide"; extra_id: string; after_index: number; title: string }
  | { type: "slide_value"; turn_id: string; id: string; to: number }
  | { type: "pupil"; status: "here" | "writing" | "marked" | "gone"; name: string; concept: string; paper?: PupilPaper | null }
  | ({ type: "stats" } & SessionStats);

export type JobStatus = "dispatched" | "completed" | "failed" | "cancelled";
export type DiagramFormat = "mermaid" | "svg";
export type AnnotationKind = "circle" | "box" | "highlight" | "arrow" | "callout" | "spotlight";
export type AnnotationColor = "teal" | "red" | "amber" | "blue";

export interface SlideAnnotation {
  annotation_id: string;
  slide_index: number;
  kind: AnnotationKind;
  x: number;
  y: number;
  x2?: number | null;
  y2?: number | null;
  label?: string;
  color: AnnotationColor;
  clear_previous?: boolean;
}

export interface TurnStats {
  turn_id: string;
  stt_ms?: number | null;
  first_sentence_ms?: number | null;
  first_audio_ms?: number | null;
  total_ms?: number | null;
  model_calls: number;
}

export interface SessionStats {
  cost_usd: number;
  calls: number;
  failed_calls: number;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  search_queries: number;
  unpriced_calls: number;
  by_role: Record<string, number>;
  last_turn?: TurnStats | null;
}
