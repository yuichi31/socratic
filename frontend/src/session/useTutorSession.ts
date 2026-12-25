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
import type {
  ClientMessage, HelpKind, NotesMode, ServerMessage, SessionStats, SlideAnnotation, TutorMode,
} from "../protocol";
import { serverPreferences, type Settings, type SettingsPatch } from "../settings/schema";
import { renderDiagram, type RenderedDiagram } from "../whiteboard/diagrams";
import { upsertJob, type JobView } from "./jobs";
import { COUNTDOWN_S, stayMs } from "./pacing";
import { appendTutorText, enterSlide, markInterrupted, markOutcome, type TranscriptEntry } from "./transcript";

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
  lost: boolean; // it was connected, or tried to, and the server went away; it keeps trying
  title: string;
  totalSlides: number;
  slideIndex: number;
  mode: TutorMode;
  probeAttempts: number;
  thinking: boolean; // a turn is running and no tutor text has arrived yet
  replying: boolean; // the reply is arriving; it may go on after what is on the page (there may be no sound)
  transcript: TranscriptEntry[];
  errors: string[];
  mic: MicState;
  turnsCompleted: number; // bumps on every turn_end (lets the UI refresh project data)
  taughtSlide: number | null; // the slide the last finished turn was about
  jobs: JobView[];
  jobsFinished: number; // bumps when a background job finishes (refresh notes/citations)
  stats: SessionStats | null;
  retryText: string | null; // what to resend when the last turn failed before the tutor spoke
  pendingDiagrams: PendingDiagram[];
  slideAnnotations: Record<number, SlideAnnotation[]>;
  marksTurn: string | null; // whose marks those are
  /** The last value the tutor moved on a live slide; `n` counts the moves. */
  slideMove: { slide: number; id: string; to: number; n: number } | null;
  latestExtra: LatestExtra | null; // the last extra slide the tutor's background job finished
  /** Seats are swapped: the student is teaching this pupil, or it is sitting its quiz. */
  pupil: { name: string; concept: string; quiz: boolean } | null;
}

const INITIAL: SessionView = {
  connected: false,
  lost: false,
  title: "",
  totalSlides: 0,
  slideIndex: 0,
  mode: "CALIBRATE",
  probeAttempts: 0,
  thinking: false,
  replying: false,
  transcript: [],
  errors: [],
  mic: "off",
  turnsCompleted: 0,
  taughtSlide: null,
  jobs: [],
  jobsFinished: 0,
  stats: null,
  retryText: null,
  pendingDiagrams: [],
  slideAnnotations: {},
  marksTurn: null,
  slideMove: null,
  latestExtra: null,
  pupil: null,
};

export interface SessionOptions {
  /** The student's settings. The session reads them; it changes them only through ``update``. */
  settings: Settings;
  update: (patch: SettingsPatch) => void;
  llmConfigured?: boolean;
  autoFlipPaused?: boolean;
  /** Called before moving forward from slide ``from`` (next-slide or auto-flip). Return true to hold the move,
   *  e.g. because a recap quiz is due there; the caller shows it. */
  holdForward?: (from: number) => boolean;
}

export function useTutorSession(projectId: string, opts: SessionOptions) {
  const [view, setView] = useState<SessionView>(INITIAL);
  const viewSlide = useRef(0);
  viewSlide.current = view.slideIndex; // for messages about the slide on screen
  const teaching = useRef(false);
  teaching.current = view.pupil !== null;
  const { settings, update } = opts;
  const { rate: playbackRate, narrate: autoNarrate, advance: autoFlip, name: voice } = settings.voice;
  const [autoFlipCountdown, setAutoFlipCountdown] = useState<number | null>(null);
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
  const moved = useRef<number | null>(null); // the slide turned to while the server was away
  const heardTurn = useRef<string | null>(null); // the last turn that had sound
  const activeTurn = useRef<string | null>(null); // latest turn (for routing audio)
  const interruptedTurn = useRef<string | null>(null);
  const generating = useRef(false); // server still producing the active turn
  const lastSampleRate = useRef(24000);
  const lectureStarted = useRef(false);
  const slideTimer = useRef<number | null>(null);
  const autoFlipEligibleRef = useRef(false);
  const autoFlipTickTimer = useRef<number | null>(null);
  const autoFlipAdvanceTimer = useRef<number | null>(null);
  const llmConfiguredRef = useRef(Boolean(opts.llmConfigured));
  const voiceRef = useRef(voice);
  const renders = useRef(new Map<string, RenderedDiagram>()); // `${job_id}:${attempt}` -> rendering
  const fatalClosed = useRef(false);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const connectFn = useRef<(() => void) | null>(null);

  useEffect(() => {
    llmConfiguredRef.current = Boolean(opts.llmConfigured);
  }, [opts.llmConfigured]);

  const preferencesRef = useRef(serverPreferences(settings));
  preferencesRef.current = serverPreferences(settings);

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

  const setAutoFlip = useCallback((next: boolean) => {
    update({ voice: next ? { advance: true, narrate: true } : { advance: false } });
  }, [update]);

  // Settings changed while the session is open: tell the server, and stop what no longer applies.
  const preferencesKey = JSON.stringify(preferencesRef.current);
  useEffect(() => {
    send({ type: "preferences", ...preferencesRef.current });
  }, [preferencesKey, send]);
  useEffect(() => {
    send({ type: "voice", voice });
  }, [voice, send]);
  useEffect(() => {
    if (!autoFlip) cancelAutoFlip();
  }, [autoFlip, cancelAutoFlip]);
  useEffect(() => {
    if (autoNarrate || slideTimer.current === null) return;
    window.clearTimeout(slideTimer.current);
    slideTimer.current = null;
  }, [autoNarrate]);

  const setNotesModePreference = useCallback((notesMode: NotesMode) => {
    send({ type: "preferences", notes_mode: notesMode });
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
        send({ type: "preferences", ...preferencesRef.current });
        if (msg.voice !== voiceRef.current) send({ type: "voice", voice: voiceRef.current });
        setView((v) => {
          // Back after a dropped connection: stay on the slide the student went to meanwhile.
          const at = v.lost && v.totalSlides === msg.total_slides ? v.slideIndex : msg.slide_index;
          return { ...v, connected: true, lost: false, pupil: null, title: msg.title, totalSlides: msg.total_slides, slideIndex: at, mode: msg.mode, transcript: enterSlide(v.transcript, at) };
        });
        if (moved.current !== null && moved.current !== msg.slide_index && moved.current < msg.total_slides) send({ type: "slide", index: moved.current, narrate: false });
        moved.current = null;
        break;
      case "state":
        cancelAutoFlip();
        setView((v) => ({ ...v, mode: msg.mode, slideIndex: msg.slide_index, probeAttempts: msg.probe_attempts,
          transcript: v.slideIndex === msg.slide_index ? v.transcript : enterSlide(v.transcript, msg.slide_index) }));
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
        setView((v) => ({ ...v, thinking: false, replying: true, transcript: appendTutorText(v.transcript, msg.turn_id, msg.text, v.pupil?.name) }));
        break;
      case "audio":
        if (msg.turn_id === interruptedTurn.current) break;
        if (msg.turn_id === activeTurn.current) {
          lastSampleRate.current = msg.sample_rate;
          heardTurn.current = msg.turn_id;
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
        setView((v) => ({ ...v, thinking: false, replying: false, mode: msg.mode, probeAttempts: msg.probe_attempts,
          turnsCompleted: v.turnsCompleted + 1, taughtSlide: v.slideIndex,
          transcript: msg.assessment ? markOutcome(v.transcript, msg.turn_id, msg.assessment) : v.transcript }));
        break;
      }
      case "interrupted":
        generating.current = false;
        cancelAutoFlip();
        setView((v) => ({ ...v, replying: false, transcript: markInterrupted(v.transcript, msg.turn_id, msg.heard_text) }));
        break;
      case "error":
        if (msg.fatal) fatalClosed.current = true;
        if (msg.turn_id && msg.turn_id === activeTurn.current) generating.current = false;
        cancelAutoFlip();
        setView((v) => ({
          ...v,
          thinking: false,
          replying: false,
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
          // A new reply starts with a clean slide.
          const existing = ann.clear_previous || v.marksTurn !== msg.turn_id ? [] : (v.slideAnnotations[ann.slide_index] ?? []);
          return {
            ...v,
            marksTurn: msg.turn_id,
            slideAnnotations: {
              ...v.slideAnnotations,
              [ann.slide_index]: [...existing, ann],
            },
          };
        });
        break;
      }
      case "slide_value":
        setView((v) => ({ ...v, slideMove: { slide: v.slideIndex, id: msg.id, to: msg.to, n: (v.slideMove?.n ?? 0) + 1 } }));
        break;
      case "pupil":
        cancelAutoFlip();
        setView((v) => {
          const entry = (role: "aside" | "paper", text: string): TranscriptEntry => ({ id: `${role}:${v.transcript.length}`, role, text });
          const pupil = msg.status === "here" || msg.status === "writing" ? { name: msg.name, concept: msg.concept, quiz: msg.status === "writing" } : null;
          const added = msg.status === "here" && !v.pupil ? [entry("aside", `${msg.name} sits down. You're the teacher now.`)]
            : msg.status === "gone" ? [entry("aside", `${msg.name} leaves, and your tutor is back.`)]
            : msg.paper ? [{ ...entry("paper", ""), paper: msg.paper, pupil: msg.name }] : [];
          return { ...v, pupil, thinking: msg.status === "here" && !v.pupil, transcript: [...v.transcript, ...added] };
        });
        break;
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
        setView((v) => ({ ...v, connected: false, lost: !disposed, thinking: false, replying: false }));
        if (!disposed && !fatalClosed.current) {
          const delay = BACKOFF_MS[Math.min(reconnectAttempt.current, BACKOFF_MS.length - 1)];
          reconnectAttempt.current += 1;
          reconnectTimer.current = window.setTimeout(connect, delay);
        }
      };
      socket.onerror = () => {
        /* the close event follows, and the header says it is reconnecting */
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
    if (!view.connected || !opts.llmConfigured || lectureStarted.current) return;
    lectureStarted.current = true; // decided once: turning narration on later starts with the next slide
    if (!autoNarrate) return;
    void player.current.unlock();
    setView((v) => ({ ...v, thinking: true }));
    send({ type: "start_lecture" });
  }, [view.connected, opts.llmConfigured, autoNarrate, send]);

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

  /** A hint on the open question, or its explanation. Never counted as an answer. */
  const askForHelp = useCallback(async (kind: HelpKind) => {
    clearSlideTimer();
    cancelAutoFlip();
    await player.current.unlock();
    interruptTutor();
    setView((v) => ({ ...v, thinking: true, retryText: null }));
    send({ type: "help", kind });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send]);

  /** The student moved something on the slide. The tutor hears of it with the next turn. */
  const explored = useCallback((values: Record<string, number>, reading: string) => {
    cancelAutoFlip();
    send({ type: "explored", slide_index: viewSlide.current, values, reading });
  }, [cancelAutoFlip, send]);

  /** The curve they drew before seeing it: the tutor talks about the difference. */
  const sendGuess = useCallback(async (guess: { close: number; summary: string }) => {
    clearSlideTimer();
    cancelAutoFlip();
    await player.current.unlock();
    interruptTutor();
    setView((v) => ({ ...v, thinking: true, retryText: null }));
    send({ type: "guess", slide_index: viewSlide.current, close: guess.close, summary: guess.summary });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send]);

  /** Swap seats ("call"), give the pupil its quiz, or swap back. */
  const askPupil = useCallback(async (what: "call" | "quiz" | "leave") => {
    clearSlideTimer();
    cancelAutoFlip();
    await player.current.unlock();
    interruptTutor();
    setView((v) => ({ ...v, retryText: null }));
    send({ type: "pupil", do: what });
  }, [cancelAutoFlip, clearSlideTimer, interruptTutor, send]);

  /** Add, change or remove entries the server doesn't know about (quiz cards). */
  const editThread = useCallback((change: (entries: TranscriptEntry[]) => TranscriptEntry[]) => {
    setView((v) => ({ ...v, transcript: change(v.transcript) }));
  }, []);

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
      showPttHint("Keep holding while you speak");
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
        showPttHint("Keep holding while you speak");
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

  const holdForwardRef = useRef(opts.holdForward);
  holdForwardRef.current = opts.holdForward;

  const goToSlide = useCallback((index: number) => {
    if (index < 0 || (view.totalSlides && index >= view.totalSlides)) return;
    if (index === view.slideIndex + 1 && holdForwardRef.current?.(view.slideIndex)) {
      cancelAutoFlip();
      return;
    }
    cancelAutoFlip();
    setView((v) => ({ ...v, slideIndex: index, transcript: enterSlide(v.transcript, index) }));
    if (!view.connected) {
      moved.current = index; // told to the server when it's back
      return;
    }
    send({ type: "slide", index, narrate: false });
    interruptTutor();
    clearSlideTimer();
    if (autoNarrate && llmConfiguredRef.current && !teaching.current) {
      slideTimer.current = window.setTimeout(() => {
        slideTimer.current = null;
        void player.current.unlock();
        setView((v) => ({ ...v, thinking: true }));
        send({ type: "slide", index, narrate: true });
      }, 350);
    }
  }, [autoNarrate, cancelAutoFlip, clearSlideTimer, interruptTutor, send, view.connected, view.slideIndex, view.totalSlides]);

  const advanceNow = useCallback(() => {
    const next = view.slideIndex + 1;
    if (view.totalSlides && next >= view.totalSlides) {
      cancelAutoFlip();
      return;
    }
    goToSlide(next);
  }, [cancelAutoFlip, goToSlide, view.slideIndex, view.totalSlides]);

  useEffect(() => () => clearAutoFlipTimers(), [clearAutoFlipTimers]);

  // Professor-led Auto-Flip: after an EXPLAIN turn finishes speaking cleanly (or, without sound, once there
  // was time to read it), show a short cancellable countdown before moving to the next slide.
  useEffect(() => {
    const stillSpeaking = view.thinking || speaking || generating.current || player.current.busy;
    const hardBlocked =
      !autoFlip ||
      !autoNarrate ||
      !view.connected ||
      Boolean(opts.autoFlipPaused) ||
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
    const said = view.transcript.filter((e) => e.id.startsWith(`${activeTurn.current}:tutor`)).map((e) => e.text).join(" ");
    const stay = stayMs(said, heardTurn.current === activeTurn.current);
    const tick = (left: number) => {
      setAutoFlipCountdown(left);
      autoFlipTickTimer.current = left > 1 ? window.setTimeout(() => tick(left - 1), 1000) : null;
    };
    autoFlipTickTimer.current = window.setTimeout(() => tick(COUNTDOWN_S), stay - COUNTDOWN_S * 1000);
    autoFlipAdvanceTimer.current = window.setTimeout(() => {
      autoFlipAdvanceTimer.current = null;
      clearAutoFlipTimers();
      setAutoFlipCountdown(null);
      setView((v) => ({ ...v, slideIndex: targetSlide, thinking: Boolean(llmConfiguredRef.current),
        transcript: enterSlide(v.transcript, targetSlide) }));
      void player.current.unlock();
      send({ type: "slide", index: targetSlide, narrate: Boolean(llmConfiguredRef.current) });
    }, stay);
  }, [
    autoFlip,
    autoFlipCountdown,
    autoNarrate,
    cancelAutoFlip,
    clearAutoFlipTimers,
    opts.autoFlipPaused,
    ptt,
    send,
    speaking,
    view.connected,
    view.mic,
    view.mode,
    view.slideIndex,
    view.thinking,
    view.totalSlides,
    view.transcript,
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
    view, autoNarrate, autoFlip, setAutoFlip, askForHelp, explored, sendGuess, editThread,
    autoFlipCountdown, cancelAutoFlip, advanceNow, setNotesModePreference,
    speaking, stopSpeaking, ptt, pttHint, isPttHeld, startPushToTalk, stopPushToTalk, cancelPushToTalk,
    audioBlocked, unlockAudio, narrateCurrentSlide, sendText, toggleMic, goToSlide, setMode, sendWhiteboard,
    dismissErrors, debrief, stopMic, retry, reconnect, showDiagram, diagramsPlaced, clearProfessorAnnotations,
    viewExtra, askPupil,
  };
}
