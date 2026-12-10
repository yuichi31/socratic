import { useState, type FormEvent, type PointerEvent, type RefObject } from "react";
import type { MicState, PttState } from "../session/useTutorSession";
import { IconArrowUp, IconMic, IconMicOff, IconWhiteboard, SoundWave } from "./Icons";

interface Props {
  mic: MicState;
  ptt: PttState;
  disabled: boolean;
  dark?: boolean;
  inputRef?: RefObject<HTMLInputElement>;
  onToggleMic: () => void;
  onStartPtt: () => void;
  onStopPtt: () => void;
  onCancelPtt: () => void;
  onSend: (text: string) => void;
  onOpenWhiteboard: () => void;
}

const MIC_LABEL: Record<MicState, string> = {
  off: "Hands-free",
  starting: "Starting…",
  listening: "Listening",
  hearing: "Hearing you",
  error: "Mic error",
};

/** Bottom command bar: hold-to-talk trigger, optional VAD toggle, typed input, and whiteboard. */
export function Composer({
  mic,
  ptt,
  disabled,
  dark,
  inputRef,
  onToggleMic,
  onStartPtt,
  onStopPtt,
  onCancelPtt,
  onSend,
  onOpenWhiteboard,
}: Props) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    onSend(value);
    setText("");
  };

  const handlePttDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || disabled || ptt !== "idle") return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events may not have an active pointer */
    }
    onStartPtt();
  };

  const handlePttUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (ptt === "idle") return;
    e.preventDefault();
    onStopPtt();
  };

  return (
    <form className={dark ? "composer dark-chat" : "composer"} onSubmit={submit}>
      <div className="voice-controls">
        <button
          type="button"
          className={`ptt-btn ${ptt}`}
          disabled={disabled}
          onPointerDown={handlePttDown}
          onPointerUp={handlePttUp}
          onPointerCancel={onCancelPtt}
          onContextMenu={(e) => e.preventDefault()}
          title="Hold Space or press and hold to talk"
          aria-pressed={ptt !== "idle"}
        >
          {ptt === "idle" && (
            <>
              <IconMic size={14} />
              <span>Hold to talk</span>
              <kbd className="ptt-kbd">Space</kbd>
            </>
          )}
          {ptt === "starting" && (
            <>
              <span className="dot" />
              <span>Opening…</span>
            </>
          )}
          {ptt === "recording" && (
            <>
              <span className="dot" />
              <SoundWave className="mini" />
              <span>Release to send</span>
            </>
          )}
        </button>

        <button
          type="button"
          className={`mic ${mic}`}
          onClick={onToggleMic}
          disabled={disabled || mic === "starting"}
          title="Toggle hands-free voice (M)"
          aria-pressed={mic === "listening" || mic === "hearing"}
        >
          <span className="dot" />
          {mic === "off" || mic === "error" ? <IconMicOff size={13} /> : <IconMic size={13} />}
          <span>{MIC_LABEL[mic]}</span>
        </button>
      </div>
      <div className="composer-input-wrap">
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask your professor anything…  ( / )"
          disabled={disabled}
          aria-label="Message the tutor"
        />
      </div>
      <button type="submit" className="send-btn" disabled={disabled || !text.trim()}>
        <IconArrowUp size={15} />
        <span>Send</span>
      </button>
      <button type="button" className="ghost wb-open-btn" onClick={onOpenWhiteboard} disabled={disabled} title="Open whiteboard (W)">
        <IconWhiteboard size={15} />
        <span>Whiteboard</span>
      </button>
    </form>
  );
}
