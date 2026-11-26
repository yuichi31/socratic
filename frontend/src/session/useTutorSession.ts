// One live study session: the WebSocket, tutor audio playback, the mic, and
// the transcript, behind a small set of actions for the UI.
//
// Barge-in, step by step:
//   1. VAD hears voice      -> pause tutor audio instantly (reversible)
//   2. VAD confirms speech  -> stop audio, send {interrupt, turn_id, spoken_ms}
//      VAD misfire (cough)  -> resume tutor audio
//   3. utterance ends       -> send it as WAV; the server transcribes it

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Mic } from "../audio/mic";
import { PcmPlayer } from "../audio/player";
import { blobToBase64, bytesToBase64 } from "../audio/wav";
import type { ClientMessage, ServerMessage, TutorMode } from "../protocol";
import { appendTutorText, markInterrupted, type TranscriptEntry } from "./transcript";

export type { TranscriptEntry } from "./transcript";

export type MicState = "off" | "starting" | "listening" | "hearing" | "error";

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
};

export function useTutorSession(projectId: string) {
  const [view, setView] = useState<SessionView>(INITIAL);
  const ws = useRef<WebSocket | null>(null);
  const player = useRef(new PcmPlayer());
  const mic = useRef(new Mic());
  const activeTurn = useRef<string | null>(null); // latest turn (for routing audio)
  const generating = useRef(false); // server still producing the active turn

  const send = useCallback((message: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(message));
  }, []);

  const pushError = useCallback((message: string) => {
    setView((v) => ({ ...v, errors: [...v.errors.slice(-4), message] }));
  }, []);

  // --- inbound -------------------------------------------------------------

  const onMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case "session":
        setView((v) => ({ ...v, connected: true, title: msg.title, totalSlides: msg.total_slides,
          slideIndex: msg.slide_index, mode: msg.mode }));
        break;
      case "state":
        setView((v) => ({ ...v, mode: msg.mode, slideIndex: msg.slide_index, probeAttempts: msg.probe_attempts }));
        break;
      case "transcript":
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
        setView((v) => ({ ...v, thinking: false, transcript: appendTutorText(v.transcript, msg.turn_id, msg.text) }));
        break;
      case "audio":
        if (msg.turn_id === activeTurn.current) player.current.enqueue(msg.turn_id, msg.data, msg.sample_rate);
        break;
      case "turn_end":
        generating.current = false;
        setView((v) => ({ ...v, thinking: false, mode: msg.mode, probeAttempts: msg.probe_attempts,
          turnsCompleted: v.turnsCompleted + 1 }));
        break;
      case "interrupted":
        generating.current = false;
        setView((v) => ({ ...v, transcript: markInterrupted(v.transcript, msg.turn_id, msg.heard_text) }));
        break;
      case "error":
        if (msg.turn_id) generating.current = false;
        setView((v) => ({ ...v, thinking: false }));
        pushError(msg.message);
        break;
    }
  }, [pushError]);

  // --- connection ----------------------------------------------------------

  useEffect(() => {
    const socket = new WebSocket(api.sessionUrl(projectId));
    ws.current = socket;
    socket.onmessage = (e) => onMessage(JSON.parse(e.data) as ServerMessage);
    socket.onclose = () => setView((v) => ({ ...v, connected: false }));
    socket.onerror = () => pushError("Lost connection to the tutor server.");
    const currentPlayer = player.current;
    const currentMic = mic.current;
    return () => {
      socket.close();
      currentPlayer.stop();
      void currentMic.destroy();
    };
  }, [projectId, onMessage, pushError]);

  // --- barge-in ------------------------------------------------------------

  // Only a turn the student has NOT fully heard can be interrupted: one still
  // generating, or one whose audio is still queued. Interrupting a finished
  // turn would wrongly mark it "[user interrupted]" on the server.
  const interruptTutor = useCallback(() => {
    const turnId = activeTurn.current;
    if (!turnId || (!generating.current && !player.current.busy)) return;
    const spokenMs = player.current.playedMs();
    player.current.stop();
    activeTurn.current = null;
    generating.current = false;
    send({ type: "interrupt", turn_id: turnId, spoken_ms: spokenMs });
  }, [send]);

  // --- actions -------------------------------------------------------------

  const sendText = useCallback(async (text: string) => {
    await player.current.unlock();
    interruptTutor();
    send({ type: "text", text });
  }, [interruptTutor, send]);

  const toggleMic = useCallback(async () => {
    if (view.mic === "listening" || view.mic === "hearing") {
      await mic.current.pause();
      setView((v) => ({ ...v, mic: "off" }));
      return;
    }
    setView((v) => ({ ...v, mic: "starting" }));
    try {
      await player.current.unlock();
      await mic.current.start({
        onSpeechStart: () => {
          setView((v) => ({ ...v, mic: "hearing" }));
          void player.current.pause();
        },
        onSpeechReal: () => interruptTutor(),
        onMisfire: () => {
          setView((v) => ({ ...v, mic: "listening" }));
          void player.current.resume();
        },
        onUtterance: (wav) => {
          setView((v) => ({ ...v, mic: "listening" }));
          send({ type: "utterance", mime_type: "audio/wav", data: bytesToBase64(wav) });
        },
      });
      setView((v) => ({ ...v, mic: "listening" }));
    } catch (err) {
      setView((v) => ({ ...v, mic: "error" }));
      pushError(`Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [view.mic, interruptTutor, send, pushError]);

  const goToSlide = useCallback((index: number) => {
    if (index < 0 || (view.totalSlides && index >= view.totalSlides)) return;
    setView((v) => ({ ...v, slideIndex: index }));
    send({ type: "slide", index });
  }, [send, view.totalSlides]);

  const setMode = useCallback((mode: TutorMode) => send({ type: "mode", mode }), [send]);

  const sendWhiteboard = useCallback(async (png: Blob, summary?: string) => {
    send({ type: "whiteboard", png: await blobToBase64(png), summary: summary ?? null });
  }, [send]);

  const dismissErrors = useCallback(() => setView((v) => ({ ...v, errors: [] })), []);

  /** Ask the tutor to go through a graded assignment's mistakes. */
  const debrief = useCallback(async (assignmentId: string) => {
    await player.current.unlock();
    interruptTutor();
    send({ type: "debrief", assignment_id: assignmentId });
  }, [interruptTutor, send]);

  /** Turn the VAD mic off (e.g. while recording a teach-back, so it isn't sent to the tutor). */
  const stopMic = useCallback(async () => {
    await mic.current.pause();
    setView((v) => ({ ...v, mic: "off" }));
  }, []);

  return { view, sendText, toggleMic, goToSlide, setMode, sendWhiteboard, dismissErrors, debrief, stopMic };
}
