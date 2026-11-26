// WebSocket message contract. Mirrors backend/voice/protocol.py, which is the
// source of truth; tests/test_protocol_sync.py fails if the type names drift.

export type TutorMode =
  | "CALIBRATE"
  | "EXPLAIN"
  | "SOCRATIC_PROBE"
  | "WHITEBOARD_CRITIQUE"
  | "ASSIGNMENT_DEBRIEF";

// client -> server
export type ClientMessage =
  | { type: "utterance"; mime_type: string; data: string }
  | { type: "text"; text: string }
  | { type: "interrupt"; turn_id: string; spoken_ms: number }
  | { type: "slide"; index: number }
  | { type: "whiteboard"; png: string; summary?: string | null }
  | { type: "mode"; mode: TutorMode }
  | { type: "debrief"; assignment_id: string };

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
    }
  | { type: "state"; mode: TutorMode; slide_index: number; probe_attempts: number }
  | { type: "transcript"; turn_id: string; text: string }
  | { type: "sentence"; turn_id: string; seq: number; text: string }
  | { type: "audio"; turn_id: string; seq: number; sample_rate: number; data: string }
  | { type: "turn_end"; turn_id: string; mode: TutorMode; probe_attempts: number; tool_calls: string[] }
  | { type: "interrupted"; turn_id: string; heard_text: string }
  | { type: "error"; message: string; turn_id?: string | null; fatal: boolean };
