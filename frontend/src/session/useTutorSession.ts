// One live study session: the WebSocket, tutor audio playback, the mic, and
// the transcript, behind a small set of actions for the UI.
//
// Barge-in, step by step:
//   1. VAD hears voice      -> pause tutor audio instantly (reversible)
//   2. VAD confirms speech  -> stop audio, send {interrupt, turn_id, spoken_ms}
//      VAD misfire (cough)  -> resume tutor audio
//   3. utterance ends       -> send it as WAV; the server transcribes it
//
// Diagrams (the Visual Worker): the server sends diagram_render; we render it
// (Mermaid -> Excalidraw shapes, or SVG) and send back a PNG for its vision
// check. When it passes, "diagram" arrives and the cached rendering is queued
// for the whiteboard (pendingDiagrams).

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Mic } from "../audio/mic";
import { PcmPlayer } from "../audio/player";
import { Recorder } from "../audio/recorder";
import { blobToBase64, bytesToBase64 } from "../audio/wav";
import type { ClientMessage, NotesMode, ServerMessage, SessionStats, SlideAnnotation, TutorMode } from "../protocol";
import { renderDiagram, type RenderedDiagram } from "../whiteboard/diagrams";
import { upsertJob, type JobView } from "./jobs";
import { appendTutorText, markInterrupted, type TranscriptEntry } from "./transcript";

export type { TranscriptEntry } from "./transcript";

export type MicState = "off" | "starting" | "listening" | "hearing" | "error";
export type PttState = "idle" | "starting" | "recording";

/** An extra slide the tutor's background job finished: the browser can open it. ``seq`` makes each one distinct. */
export interface LatestExtra {
  extraId: string;
  afterIndex: number;
  title: string;
  seq: number;
}

/** A diagram that passed the vision check, waiting to be placed on the whiteboard. */
export interface PendingDiagram {
  key: string;
  title: string;
  caption: string;
  rendered: RenderedDiagram;
}

export interface SessionView {
  connected: boolean;
  title: string;
  totalSlides: number;
  slideIndex: number;
  mode: TutorMode;
  probeAttempts: number;
  thinking: boolean; // a turn is running and no tutor text has arrived yet
  transcript: TranscriptEntry[];
  errors: string[];
  mic: MicState;
  turnsCompleted: number; // bumps on every turn_end (lets the UI refresh project data)
  jobs: JobView[];
  jobsFinished: number; // bumps when a background job finishes (refresh notes/citations)
  stats: SessionStats | null;
  retryText: string | null; // what to resend when the last turn failed before the tutor spoke
  pendingDiagrams: PendingDiagram[];
  slideAnnotations: Record<number, SlideAnnotation[]>;
  latestExtra: LatestExtra | null; // the last extra slide the tutor's background job finished
}

const INITIAL: SessionView = {
  connected: false,
  title: "",
  totalSlides: 0,
  slideIndex: 0,
  mode: "CALIBRATE",
  probeAttempts: 0,
  thinking: false,
  transcript: [],
  errors: [],
  mic: "off",
  turnsCompleted: 0,
  jobs: [],
  jobsFinished: 0,
  stats: null,
  retryText: null,
  pendingDiagrams: [],
  slideAnnotations: {},
  latestExtra: null,
};

const RATE_KEY = "socratic:playbackRate";
const AUTO_NARRATE_KEY = "socratic:autoNarrate";
const AUTO_FLIP_KEY = "socratic:autoFlip";
const VOICE_KEY = "socratic:voice";
const DEFAULT_RATE = 1.2;
const DEFAULT_VOICE = "Orus";

export const VOICE_OPTIONS = [
  { id: "Orus", label: "Orus · Crisp" },
  { id: "Charon", label: "Charon · Calm" },
  { id: "Sadaltager", label: "Sadaltager · Deep" },
  { id: "Puck", label: "Puck · Upbeat" },
  { id: "Fenrir", label: "Fenrir · Lively" },
  { id: "Kore", label: "Kore · Female" },
] as const;

const VALID_VOICE_IDS = new Set<string>(VOICE_OPTIONS.map((v) => v.id));

function readSavedRate(): number {
  try {
    const raw = Number(localStorage.getItem(RATE_KEY));
    if (Number.isFinite(raw) && raw >= 0.75 && raw <= 2.0) return raw;
  } catch {
    /* localStorage may be unavailable */
  }
  return DEFAULT_RATE;
}

function readAutoNarrate(): boolean {
  try {
    return localStorage.getItem(AUTO_NARRATE_KEY) === "1";
  } catch {
    return false;
  }
}

function readAutoFlip(): boolean {
  try {
    return localStorage.getItem(AUTO_FLIP_KEY) === "1";
  } catch {
    return false;
  }
}

function readSavedVoice(): string {
  try {
    const raw = localStorage.getItem(VOICE_KEY);
    if (raw && VALID_VOICE_IDS.has(raw)) return raw;
  } catch {
    /* ignore */
  }
  return DEFAULT_VOICE;
}

export interface SessionOptions {
  llmConfigured?: boolean;
  autoFlipPaused?: boolean;
  /** Called before moving forward from slide ``from`` (next-slide or auto-flip). Return true to hold the move,
   *  e.g. because a recap quiz is due there; the caller shows it. */
  holdForward?: (from: number) => boolean;
}

export function useTutorSession(projectId: string, opts?: SessionOptions) {
  const [view, setView] = useState<SessionView>(INITIAL);
  const [playbackRate, setPlaybackRateState] = useState<number>(readSavedRate);
  const [autoNarrate, setAutoNarrateState] = useState<boolean>(readAutoNarrate);
  const [autoFlip, setAutoFlipState] = useState<boolean>(readAutoFlip);
  const [autoFlipCountdown, setAutoFlipCountdown] = useState<number | null>(null);
  const [voice, setVoiceState] = useState<string>(readSavedVoice);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [ptt, setPtt] = useState<PttState>("idle");
  const [pttHint, setPttHint] = useState<string | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const player = useRef(new PcmPlayer());
  const mic = useRef(new Mic());
  const pttRecorder = useRef(new Recorder());
  const pttDesired = useRef(false);
  const pttSeq = useRef(0);
  const pttStartedAt = useRef(0);
  const pttHintTimer = useRef<number | null>(null);
  const viewMicRef = useRef<MicState>(INITIAL.mic);
  const activeTurn = useRef<string | null>(null); // latest turn (for routing audio)
  const interruptedTurn = useRef<string | null>(null);
  const generating = useRef(false); // server still producing the active turn
  const lastSampleRate = useRef(24000);
  const lectureStarted = useRef(false);
  const slideTimer = useRef<number | null>(null);
  const autoFlipEligibleRef = useRef(false);
  const autoFlipTickTimer = useRef<number | null>(null);
  const autoFlipAdvanceTimer = useRef<number | null>(null);
  const autoFlipRef = useRef(autoFlip);
  const llmConfiguredRef = useRef(Boolean(opts?.llmConfigured));
  const voiceRef = useRef(voice);
  const renders = useRef(new Map<string, RenderedDiagram>()); // `${job_id}:${attempt}` -> rendering
  const fatalClosed = useRef(false);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const connectFn = useRef<(() => void) | null>(null);

  useEffect(() => {
    llmConfiguredRef.current = Boolean(opts?.llmConfigured);
  }, [opts?.llmConfigured]);

  useEffect(() => {
    autoFlipRef.current = autoFlip;
  }, [autoFlip]);

  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);

  useEffect(() => {
    viewMicRef.current = view.mic;
  }, [view.mic]);

  useEffect(() => {
    const currentPlayer = player.current;
    const currentMic = mic.current;
    currentPlayer.setOnBusyChange((busy) => {
      currentMic.setTutorSpeaking(busy);
      setSpeaking(busy);
    });
    currentPlayer.setOnStateChange((blocked) => setAudioBlocked(blocked));
    const onDeviceChange = () => void currentPlayer.handleDeviceChange();
    navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);
    return () => {
      currentPlayer.setOnBusyChange(null);
      currentPlayer.setOnStateChange(null);
      navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
    };
  }, []);

  useEffect(() => {
    player.current.rate = playbackRate;
  }, [playbackRate]);

  const send = useCallback((message: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(message));
  }, []);

  const clearAutoFlipTimers = useCallback(() => {
    if (autoFlipTickTimer.current !== null) {
      window.clearTimeout(autoFlipTickTimer.current);
      autoFlipTickTimer.current = null;
    }
    if (autoFlipAdvanceTimer.current !== null) {
      window.clearTimeout(autoFlipAdvanceTimer.current);
      autoFlipAdvanceTimer.current = null;
    }
  }, []);

  const cancelAutoFlip = useCallback(() => {
    autoFlipEligibleRef.current = false;
    clearAutoFlipTimers();
    setAutoFlipCountdown(null);
  }, [clearAutoFlipTimers]);

  const setPlaybackRate = useCallback((next: number) => {
    const clamped = Math.max(0.75, Math.min(2.0, Math.round(next * 100) / 100));
    player.current.rate = clamped;
    setPlaybackRateState(clamped);
    try {
      localStorage.setItem(RATE_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  }, []);

  const setAutoNarrate = useCallback((next: boolean) => {
    setAutoNarrateState(next);
    if (!next && slideTimer.current !== null) {
      window.clearTimeout(slideTimer.current);
      slideTimer.current = null;
    }
    if (!next && autoFlipRef.current) {
      autoFlipRef.current = false;
      setAutoFlipState(false);
      cancelAutoFlip();
      try {
        localStorage.setItem(AUTO_FLIP_KEY, "0");
      } catch {
        /* ignore */
      }
      send({ type: "preferences", auto_flip: false });
    }
    try {
      localStorage.setItem(AUTO_NARRATE_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [cancelAutoFlip, send]);

  const setAutoFlip = useCallback((next: boolean) => {
    autoFlipRef.current = next;
    setAutoFlipState(next);
    if (next) {
      setAutoNarrateState(true);
      try {
        localStorage.setItem(AUTO_NARRATE_KEY, "1");
      } catch {
        /* ignore */
      }
    } else {
      cancelAutoFlip();
    }
    try {
      localStorage.setItem(AUTO_FLIP_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
    send({ type: "preferences", auto_flip: next });
  }, [cancelAutoFlip, send]);

  const setNotesModePreference = useCallback((notesMode: NotesMode) => {
    send({ type: "preferences", notes_mode: notesMode });
  }, [send]);

  const setVoice = useCallback((next: string) => {
    if (!VALID_VOICE_IDS.has(next)) return;
    voiceRef.current = next;
    setVoiceState(next);
    try {
      localStorage.setItem(VOICE_KEY, next);
    } catch {
      /* ignore */
    }
    send({ type: "voice", voice: next });
  }, [send]);

  const pushError = useCallback((message: string) => {
    setView((v) => ({ ...v, errors: [...v.errors.slice(-4), message] }));
  }, []);

  // --- inbound -------------------------------------------------------------

  const onMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case "session":
        reconnectAttempt.current = 0;
        cancelAutoFlip();
        if (voiceRef.current && msg.voice !== voiceRef.current) {
          send({ type: "voice", voice: voiceRef.current });
        }
        if (autoFlipRef.current && msg.auto_flip !== autoFlipRef.current) {
          send({ type: "preferences", auto_flip: autoFlipRef.current });
        }
        setView((v) => ({ ...v, connected: true, title: msg.title, totalSlides: msg.total_slides,
          slideIndex: msg.slide_index, mode: msg.mode }));
        break;
      case "state":
        cancelAutoFlip();
        setView((v) => ({ ...v, mode: msg.mode, slideIndex: msg.slide_index, probeAttempts: msg.probe_attempts }));
        break;
      case "transcript":
        cancelAutoFlip();
        interruptedTurn.current = null;
        activeTurn.current = msg.turn_id;
        generating.current = Boolean(msg.text);
        setView((v) => ({
          ...v,
          thinking: Boolean(msg.text),
          transcript: msg.text
            ? [...v.transcript, { id: `${msg.turn_id}:student`, role: "student", text: msg.text }]
            : v.transcript,
        }));
        break;
      case "sentence":
        if (msg.turn_id === interruptedTurn.current) break;
        if (activeTurn.current !== msg.turn_id) {
          activeTurn.current = msg.turn_id;
          generating.current = true;
        }
        setView((v) => ({ ...v, thinking: false, transcript: appendTutorText(v.transcript, msg.turn_id, msg.text) }));
        break;
      case "audio":
        if (msg.turn_id === interruptedTurn.current) break;
        if (msg.turn_id === activeTurn.current) {
          lastSampleRate.current = msg.sample_rate;
          player.current.enqueue(msg.turn_id, msg.data, msg.sample_rate);
        }
        break;
      case "turn_end": {
        const isCurrent = activeTurn.current === msg.turn_id && interruptedTurn.current !== msg.turn_id;
        if (activeTurn.current === msg.turn_id) {
          player.current.flush(msg.turn_id, lastSampleRate.current);
        }
        generating.current = false;
        const usedGoToSlide = (msg.tool_calls ?? []).includes("go_to_slide");
        if (isCurrent && msg.mode === "EXPLAIN" && !usedGoToSlide) {
          autoFlipEligibleRef.current = true;
        }
        setView((v) => ({ ...v, thinking: false, mode: msg.mode, probeAttempts: msg.probe_attempts,
          turnsCompleted: v.turnsCompleted + 1 }));
        break;
      }
      case "interrupted":
        generating.current = false;
        cancelAutoFlip();
        setView((v) => ({ ...v, transcript: markInterrupted(v.transcript, msg.turn_id, msg.heard_text) }));
        break;
      case "error":
        if (msg.fatal) fatalClosed.current = true;
        if (msg.turn_id && msg.turn_id === activeTurn.current) generating.current = false;
        cancelAutoFlip();
        setView((v) => ({
          ...v,
          thinking: false,
          retryText: msg.turn_id ? (msg.retry_text ?? null) : v.retryText,
        }));
        pushError(msg.message);
        break;
      case "job": {
        const finished = msg.status !== "dispatched";
        if (msg.kind === "draw_diagram" && (msg.status === "failed" || msg.status === "cancelled")) {
          for (const key of renders.current.keys()) {
            if (key.startsWith(`${msg.job_id}:`)) renders.current.delete(key);
          }
        }
        setView((v) => ({
          ...v,
          jobs: upsertJob(v.jobs, msg),
          jobsFinished: v.jobsFinished + (finished ? 1 : 0),
        }));
        break;
      }
      case "diagram_render":
        void renderForCheck(msg.job_id, msg.attempt, msg.format, msg.source);
        break;
      case "diagram":
        void queueDiagram(msg.job_id, msg.attempt, msg.diagram_id, msg.slide_index, msg.format, msg.source, msg.title, msg.caption);
        break;
      case "extra_slide":
        setView((v) => ({
          ...v,
          latestExtra: {
            extraId: msg.extra_id,
            afterIndex: msg.after_index,
            title: msg.title,
            seq: (v.latestExtra?.seq ?? 0) + 1,
          },
        }));
        break;
      case "slide_annotation": {
        const ann = msg.annotation;
        setView((v) => {
          const existing = ann.clear_previous ? [] : (v.slideAnnotations[ann.slide_index] ?? []);
          return {
            ...v,
            slideAnnotations: {
              ...v.slideAnnotations,
              [ann.slide_index]: [...existing, ann],
            },
          };
        });
        break;
      }
      case "stats": {
        const { type: _type, ...stats } = msg;
        setView((v) => ({ ...v, stats }));
        break;
      }
    }
    // renderForCheck / queueDiagram only use refs and setView, so they are stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancelAutoFlip, pushError, send]);

  // --- diagrams --------------------------------------------------------------

  async function renderForCheck(jobId: string, attempt: number, format: "mermaid" | "svg", source: string) {
    try {
      const rendered = await renderDiagram(format, source);
      renders.current.set(`${jobId}:${attempt}`, rendered);
      send({ type: "diagram_rendered", job_id: jobId, attempt, png: await blobToBase64(rendered.png) });
    } catch (err) {
      send({ type: "diagram_rendered", job_id: jobId, attempt, error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function queueDiagram(
    jobId: string,
    attempt: number,
    diagramId: string,
    slideIndex: number,
    format: "mermaid" | "svg",
    source: string,
    title: string,
    caption: string,
  ) {
    const key = `${jobId}:${attempt}`;
    for (const cached of renders.current.keys()) {
      if (cached.startsWith(`${jobId}:`)) renders.current.delete(cached);
    }
    const id = `diag:${diagramId || key}`;
    setView((v) => {
      if (v.transcript.some((entry) => entry.id === id)) return v;
      return {
        ...v,
        transcript: [
          ...v.transcript,
          {
            id,
            role: "tutor",
            text: caption || title,
            diagram: { diagramId, format, source, title, caption, slideIndex },
          },
        ],
      };
    });
  }

  // --- connection ----------------------------------------------------------

  useEffect(() => {
    let disposed = false;
    fatalClosed.current = false;
    reconnectAttempt.current = 0;
    const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];

    const connect = () => {
      if (disposed || fatalClosed.current) return;
      const prev = ws.current;
      if (prev && prev.readyState <= WebSocket.OPEN) prev.close();
      const socket = new WebSocket(api.sessionUrl(projectId));
      ws.current = socket;
      socket.onmessage = (e) => onMessage(JSON.parse(e.data) as ServerMessage);
      socket.onclose = () => {
        if (ws.current !== socket) return;
        ws.current = null;
        generating.current = false;
        setView((v) => ({ ...v, connected: false, thinking: false }));
        if (!disposed && !fatalClosed.current) {
          const delay = BACKOFF_MS[Math.min(reconnectAttempt.current, BACKOFF_MS.length - 1)];
          reconnectAttempt.current += 1;
          reconnectTimer.current = window.setTimeout(connect, delay);
        }
      };
      socket.onerror = () => {
        if (ws.current !== socket || disposed) return;
        pushError("Lost connection to the tutor server.");
      };
    };

    connectFn.current = () => {
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      reconnectAttempt.current = 0;
      fatalClosed.current = false;
      connect();
    };
    connect();

    const currentPlayer = player.current;
    const currentMic = mic.current;
    const currentPttRecorder = pttRecorder.current;
    lectureStarted.current = false;
    return () => {
      disposed = true;
      connectFn.current = null;
      if (slideTimer.current !== null) {
        window.clearTimeout(slideTimer.current);
        slideTimer.current = null;
      }
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      if (pttHintTimer.current !== null) {
        window.clearTimeout(pttHintTimer.current);
        pttHintTimer.current = null;
      }
      pttDesired.current = false;
      pttSeq.current += 1;
      currentPttRecorder.abort();
      ws.current?.close();
      currentPlayer.stop();
      void currentMic.destroy();
    };
  }, [projectId, onMessage, pushError]);

  useEffect(() => {
    if (!view.connected || !opts?.llmConfigured || !autoNarrate || lectureStarted.current) return;
    lectureStarted.current = true;
    void player.current.unlock();
    setView((v) => ({ ...v, thinking: true }));
    send({ type: "start_lecture" });
  }, [view.connected, opts?.llmConfigured, autoNarrate, send]);

  const reconnect = useCallback(() => {
    connectFn.current?.();
  }, []);

  const clearSlideTimer = useCallback(() => {
    if (slideTimer.current !== null) {
      window.clearTimeout(slideTimer.current);
      slideTimer.current = null;
    }
  }, []);

  // --- barge-in ------------------------------------------------------------

  // Only a turn the student has NOT fully heard can be interrupted: one still
  // generating, or one whose audio is still queued. Interrupting a finished
  // turn would wrongly mark it "[user interrupted]" on the server.
  const interruptTutor = useCallback(() => {
    const turnId = activeTurn.current;
    if (!turnId || (!generating.current && !player.current.busy)) return;
    const spokenMs = player.current.playedMs();
    player.current.stop();
    interruptedTurn.current = turnId;
    activeTurn.current = null;
    generating.current = false;
    send({ type: "interrupt", turn_id: turnId, spoken_ms: spokenMs });
  }, [send]);

  // --- actions -------------------------------------------------------------

  const sendText = useCallback(async (text: string) => {
    clearSlideTimer();
    cancelAutoFlip();
    await player.current.unlock();
    interruptTutor();
    setView((v) => ({ ...v, retryText: null }));
    send({ type: "text", text });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send]);

  /** Resend what the student said when the last turn failed before the tutor answered. */
  const retry = useCallback(async () => {
    const text = view.retryText;
    if (!text) return;
    setView((v) => ({ ...v, errors: [], retryText: null }));
    await sendText(text);
  }, [view.retryText, sendText]);

  /** Show a saved diagram again (Notes tab). */
  const showDiagram = useCallback(async (format: "mermaid" | "svg", source: string, title: string, caption: string) => {
    try {
      const rendered = await renderDiagram(format, source);
      const key = `saved:${Date.now()}`;
      setView((v) => ({ ...v, pendingDiagrams: [...v.pendingDiagrams, { key, title, caption, rendered }] }));
    } catch (err) {
      pushError(`Couldn't show the diagram: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [pushError]);

  /** The whiteboard placed these diagrams. */
  const diagramsPlaced = useCallback((keys: string[]) => {
    setView((v) => ({ ...v, pendingDiagrams: v.pendingDiagrams.filter((d) => !keys.includes(d.key)) }));
  }, []);

  const showPttHint = useCallback((message: string) => {
    if (pttHintTimer.current !== null) window.clearTimeout(pttHintTimer.current);
    setPttHint(message);
    pttHintTimer.current = window.setTimeout(() => {
      pttHintTimer.current = null;
      setPttHint(null);
    }, 1800);
  }, []);

  const isPttHeld = useCallback(() => pttDesired.current || pttRecorder.current.recording, []);

  const cancelPushToTalk = useCallback(() => {
    pttDesired.current = false;
    pttSeq.current += 1;
    pttRecorder.current.abort();
    void player.current.releaseIdleContext();
    setPtt("idle");
  }, []);

  const startPushToTalk = useCallback(async () => {
    if (pttDesired.current) return;
    pttDesired.current = true;
    const seq = ++pttSeq.current;
    setPttHint(null);

    // Silence tutor audio before opening the mic so output doesn't bleed into capture.
    clearSlideTimer();
    cancelAutoFlip();
    interruptTutor();
    player.current.unduck();

    if (viewMicRef.current === "listening" || viewMicRef.current === "hearing") {
      await mic.current.pause();
      setView((v) => ({ ...v, mic: "off" }));
      if (!pttDesired.current || pttSeq.current !== seq) return;
    }

    setPtt("starting");
    try {
      await pttRecorder.current.start();
    } catch (err) {
      pttDesired.current = false;
      pttRecorder.current.abort();
      setPtt("idle");
      pushError(`Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    if (!pttDesired.current || pttSeq.current !== seq) {
      pttRecorder.current.abort();
      await player.current.releaseIdleContext();
      setPtt("idle");
      return;
    }

    pttStartedAt.current = Date.now();
    setPtt("recording");
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, pushError]);

  const stopPushToTalk = useCallback(async () => {
    if (!pttDesired.current && !pttRecorder.current.recording) {
      setPtt("idle");
      return;
    }
    pttDesired.current = false;
    pttSeq.current += 1;

    if (!pttRecorder.current.recording) {
      setPtt("idle");
      showPttHint("Hold Space while speaking");
      return;
    }

    const durationMs = Date.now() - pttStartedAt.current;
    setPtt("idle");

    try {
      const blob = await pttRecorder.current.stop();
      // Release idle AudioContext after mic tracks stop so Windows Bluetooth
      // profiles restore stereo A2DP before the tutor's reply starts playing.
      await player.current.releaseIdleContext();
      if (durationMs < 250 || blob.size < 100) {
        showPttHint("Hold Space while speaking");
        return;
      }
      const mime = blob.type.split(";")[0] || "audio/webm";
      const data = await blobToBase64(blob);
      clearSlideTimer();
      cancelAutoFlip();
      setView((v) => ({ ...v, thinking: true, retryText: null }));
      send({ type: "utterance", mime_type: mime, data });
    } catch (err) {
      pttRecorder.current.abort();
      await player.current.releaseIdleContext();
      pushError(`Couldn't capture audio: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [cancelAutoFlip, clearSlideTimer, pushError, send, showPttHint]);

  const toggleMic = useCallback(async () => {
    if (view.mic === "listening" || view.mic === "hearing") {
      await mic.current.pause();
      player.current.unduck();
      await player.current.releaseIdleContext();
      setView((v) => ({ ...v, mic: "off" }));
      return;
    }
    cancelPushToTalk();
    cancelAutoFlip();
    setView((v) => ({ ...v, mic: "starting" }));
    try {
      await player.current.unlock();
      await mic.current.start({
        onSpeechStart: () => {
          setView((v) => ({ ...v, mic: "hearing" }));
          player.current.duck();
        },
        onSpeechReal: () => interruptTutor(),
        onMisfire: () => {
          setView((v) => ({ ...v, mic: "listening" }));
          player.current.unduck();
        },
        onUtterance: (wav) => {
          clearSlideTimer();
          cancelAutoFlip();
          player.current.unduck();
          setView((v) => ({ ...v, mic: "listening", thinking: true }));
          send({ type: "utterance", mime_type: "audio/wav", data: bytesToBase64(wav) });
        },
      });
      await player.current.refreshContext();
      mic.current.setTutorSpeaking(player.current.busy);
      setView((v) => ({ ...v, mic: "listening" }));
    } catch (err) {
      setView((v) => ({ ...v, mic: "error" }));
      pushError(`Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [view.mic, cancelAutoFlip, cancelPushToTalk, clearSlideTimer, interruptTutor, send, pushError]);

  const holdForwardRef = useRef(opts?.holdForward);
  holdForwardRef.current = opts?.holdForward;

  const goToSlide = useCallback((index: number) => {
    if (index < 0 || (view.totalSlides && index >= view.totalSlides)) return;
    if (index === view.slideIndex + 1 && holdForwardRef.current?.(view.slideIndex)) {
      cancelAutoFlip();
      return;
    }
    cancelAutoFlip();
    setView((v) => ({ ...v, slideIndex: index }));
    send({ type: "slide", index, narrate: false });
    interruptTutor();
    clearSlideTimer();
    if (autoNarrate && llmConfiguredRef.current) {
      slideTimer.current = window.setTimeout(() => {
        slideTimer.current = null;
        void player.current.unlock();
        setView((v) => ({ ...v, thinking: true }));
        send({ type: "slide", index, narrate: true });
      }, 350);
    }
  }, [autoNarrate, cancelAutoFlip, clearSlideTimer, interruptTutor, send, view.slideIndex, view.totalSlides]);

  const advanceNow = useCallback(() => {
    const next = view.slideIndex + 1;
    if (view.totalSlides && next >= view.totalSlides) {
      cancelAutoFlip();
      return;
    }
    goToSlide(next);
  }, [cancelAutoFlip, goToSlide, view.slideIndex, view.totalSlides]);

  useEffect(() => () => clearAutoFlipTimers(), [clearAutoFlipTimers]);

  // Professor-led Auto-Flip: after an EXPLAIN turn finishes speaking cleanly,
  // show a short cancellable 2 -> 1 countdown before moving to the next slide.
  useEffect(() => {
    const stillSpeaking = view.thinking || speaking || generating.current || player.current.busy;
    const hardBlocked =
      !autoFlip ||
      !autoNarrate ||
      !view.connected ||
      Boolean(opts?.autoFlipPaused) ||
      ptt !== "idle" ||
      view.mic === "hearing" ||
      view.mode !== "EXPLAIN" ||
      view.totalSlides <= 1 ||
      view.slideIndex >= view.totalSlides - 1;

    if (hardBlocked) {
      if (
        autoFlipEligibleRef.current ||
        autoFlipTickTimer.current !== null ||
        autoFlipAdvanceTimer.current !== null ||
        autoFlipCountdown !== null
      ) {
        cancelAutoFlip();
      }
      return;
    }
    if (stillSpeaking) {
      if (autoFlipTickTimer.current !== null || autoFlipAdvanceTimer.current !== null || autoFlipCountdown !== null) {
        clearAutoFlipTimers();
        setAutoFlipCountdown(null);
      }
      return;
    }
    if (!autoFlipEligibleRef.current || autoFlipAdvanceTimer.current !== null) return;

    autoFlipEligibleRef.current = false;
    if (holdForwardRef.current?.(view.slideIndex)) return; // a recap is due before the next slide
    const targetSlide = view.slideIndex + 1;
    setAutoFlipCountdown(2);
    autoFlipTickTimer.current = window.setTimeout(() => {
      autoFlipTickTimer.current = null;
      setAutoFlipCountdown(1);
    }, 900);
    autoFlipAdvanceTimer.current = window.setTimeout(() => {
      autoFlipAdvanceTimer.current = null;
      clearAutoFlipTimers();
      setAutoFlipCountdown(null);
      setView((v) => ({ ...v, slideIndex: targetSlide, thinking: Boolean(llmConfiguredRef.current) }));
      void player.current.unlock();
      send({ type: "slide", index: targetSlide, narrate: Boolean(llmConfiguredRef.current) });
    }, 1800);
  }, [
    autoFlip,
    autoFlipCountdown,
    autoNarrate,
    cancelAutoFlip,
    clearAutoFlipTimers,
    opts?.autoFlipPaused,
    ptt,
    send,
    speaking,
    view.connected,
    view.mic,
    view.mode,
    view.slideIndex,
    view.thinking,
    view.totalSlides,
    view.turnsCompleted,
  ]);

  const narrateCurrentSlide = useCallback(() => {
    clearSlideTimer();
    cancelAutoFlip();
    void player.current.unlock();
    interruptTutor();
    setView((v) => ({ ...v, thinking: true }));
    send({ type: "slide", index: view.slideIndex, narrate: true });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send, view.slideIndex]);

  const stopSpeaking = useCallback(() => {
    cancelAutoFlip();
    interruptTutor();
  }, [cancelAutoFlip, interruptTutor]);

  const unlockAudio = useCallback(async () => {
    await player.current.unlock();
    setAudioBlocked(player.current.blocked);
  }, []);

  const setMode = useCallback((mode: TutorMode) => {
    cancelAutoFlip();
    send({ type: "mode", mode });
  }, [cancelAutoFlip, send]);

  const sendWhiteboard = useCallback(async (png: Blob, summary?: string) => {
    cancelAutoFlip();
    send({ type: "whiteboard", png: await blobToBase64(png), summary: summary ?? null });
  }, [cancelAutoFlip, send]);

  /** Tell the server which extra slide the student has open (null: back on the deck). */
  const viewExtra = useCallback((extraId: string | null) => send({ type: "view_extra", extra_id: extraId }), [send]);

  const dismissErrors = useCallback(() => setView((v) => ({ ...v, errors: [], retryText: null })), []);

  /** Ask the tutor to go through a graded assignment's mistakes. */
  const debrief = useCallback(async (assignmentId: string) => {
    clearSlideTimer();
    cancelAutoFlip();
    await player.current.unlock();
    interruptTutor();
    send({ type: "debrief", assignment_id: assignmentId });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send]);

  const clearProfessorAnnotations = useCallback((slideIndex: number) => {
    setView((v) => {
      if (!v.slideAnnotations[slideIndex]) return v;
      const next = { ...v.slideAnnotations };
      delete next[slideIndex];
      return { ...v, slideAnnotations: next };
    });
  }, []);

  /** Turn the VAD mic off (e.g. while recording a teach-back, so it isn't sent to the tutor). */
  const stopMic = useCallback(async () => {
    cancelPushToTalk();
    await mic.current.pause();
    player.current.unduck();
    await player.current.releaseIdleContext();
    setView((v) => ({ ...v, mic: "off" }));
  }, [cancelPushToTalk]);

  return {
    view, playbackRate, setPlaybackRate, autoNarrate, setAutoNarrate, autoFlip, setAutoFlip,
    autoFlipCountdown, cancelAutoFlip, advanceNow, setNotesModePreference, voice, setVoice,
    speaking, stopSpeaking, ptt, pttHint, isPttHeld, startPushToTalk, stopPushToTalk, cancelPushToTalk,
    audioBlocked, unlockAudio, narrateCurrentSlide, sendText, toggleMic, goToSlide, setMode, sendWhiteboard,
    dismissErrors, debrief, stopMic, retry, reconnect, showDiagram, diagramsPlaced, clearProfessorAnnotations,
    viewExtra,
  };
}
