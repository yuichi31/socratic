// Where the student answers: type, hold to talk, or talk hands-free, whichever the settings allow.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { MicState, PttState } from "../session/useTutorSession";
import type { VoiceInput } from "../settings/schema";
import { IconArrowUp, IconMic, IconMicOff, IconStop, SoundWave } from "../components/Icons";

interface Props {
  input: VoiceInput;
  mic: MicState;
  ptt: PttState;
  pttHint: string | null;
  speaking: boolean;
  disabled: boolean;
  /** A question is waiting for an answer. */
  answering: boolean;
  /** The pupil the student is teaching. */
  pupil?: string;
  textRef: RefObject<HTMLTextAreaElement>;
  /** Words to start the message with; a new object each time it is asked for. */
  quote?: { text: string } | null;
  onToggleMic: () => void;
  onStartPtt: () => void;
  onStopPtt: () => void;
  onCancelPtt: () => void;
  onStopSpeaking: () => void;
  onSend: (text: string) => void;
}

const HANDSFREE: Record<MicState, string> = {
  off: "Turn the microphone on",
  starting: "Starting the microphone",
  listening: "Listening. Press to turn off",
  hearing: "Hearing you",
  error: "The microphone isn't available",
};

/** Wide enough for the longer hint. */
function useRoomy(box: Props["textRef"]): boolean {
  const [roomy, setRoomy] = useState(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRoomy(el.clientWidth > 280));
    observer.observe(el);
    return () => observer.disconnect();
  }, [box]);
  return roomy;
}

export function Composer(p: Props) {
  const [text, setText] = useState("");
  const talking = p.ptt !== "idle";
  const listening = p.mic === "listening" || p.mic === "hearing";

  useLayoutEffect(() => {
    const el = p.textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, p.textRef]);

  const { quote, textRef } = p;
  useEffect(() => {
    if (!quote) return;
    setText((was) => quote.text + was);
    textRef.current?.focus();
  }, [quote, textRef]);

  const send = () => {
    const clean = text.trim();
    if (!clean || p.disabled) return;
    p.onSend(clean);
    setText("");
  };

  const held = useRef(false);
  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || p.disabled || talking) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* no active pointer */
    }
    held.current = true;
    p.onStartPtt();
  };
  const onUp = () => {
    if (!held.current) return;
    held.current = false;
    p.onStopPtt();
  };

  const roomy = useRoomy(p.textRef);
  const byTouch = window.matchMedia("(hover: none)").matches;
  const placeholder = p.disabled ? (p.pupil ? `Wait for ${p.pupil}` : "Connecting") : talking
    ? p.ptt === "starting" ? "Opening the microphone" : "Listening. Let go to send, Esc to cancel"
    : p.pttHint
      ? p.pttHint
      : listening
        ? "Listening. Just talk, or type"
        : p.pupil ? `Explain it to ${p.pupil}`
        : p.answering
          ? p.input !== "hold" || !roomy ? "Your answer" : byTouch ? "Your answer, or hold the mic" : "Your answer. Hold Space to say it"
          : p.input !== "hold" || !roomy ? "Ask anything" : byTouch ? "Ask, or hold the mic" : "Ask anything. Hold Space to talk";

  return (
    <form
      className={`composer${talking || p.mic === "hearing" ? " live" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {p.input === "hold" && (
        <button
          type="button" className={`mic-btn${talking ? " on" : ""}`} disabled={p.disabled}
          aria-label="Hold to talk" title="Hold to talk (Space)" aria-pressed={talking}
          onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={p.onCancelPtt} onContextMenu={(e) => e.preventDefault()}
        >
          {p.ptt === "recording" ? <SoundWave /> : <IconMic size={18} />}
        </button>
      )}
      {p.input === "handsfree" && (
        <button
          type="button" className={`mic-btn${listening ? " on" : ""}`} disabled={p.disabled || p.mic === "starting"}
          aria-label={HANDSFREE[p.mic]} title={`${HANDSFREE[p.mic]} (M)`} aria-pressed={listening} onClick={p.onToggleMic}
        >
          {p.mic === "hearing" ? <SoundWave /> : listening ? <IconMic size={18} /> : <IconMicOff size={18} />}
        </button>
      )}
      <textarea
        ref={p.textRef} rows={1} value={text} placeholder={placeholder} aria-label="Message the tutor" disabled={p.disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
      {p.speaking && !text.trim() ? (
        <button type="button" className="send-btn stop" aria-label="Stop the tutor talking" title="Stop talking" onClick={p.onStopSpeaking}>
          <SoundWave /> <IconStop size={12} />
        </button>
      ) : (
        <button type="submit" className="send-btn" aria-label="Send" title="Send" disabled={p.disabled || !text.trim()}>
          <IconArrowUp size={18} strokeWidth={2.2} />
        </button>
      )}
    </form>
  );
}
