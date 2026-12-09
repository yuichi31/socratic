import { useState, type FormEvent } from "react";
import type { MicState } from "../session/useTutorSession";

interface Props {
  mic: MicState;
  disabled: boolean;
  dark?: boolean;
  onToggleMic: () => void;
  onSend: (text: string) => void;
  onOpenWhiteboard: () => void;
}

const MIC_LABEL: Record<MicState, string> = {
  off: "Mic off",
  starting: "Starting…",
  listening: "Listening",
  hearing: "Hearing you",
  error: "Mic error",
};

/** Bottom bar: mic toggle, typed input (same pipeline minus STT), whiteboard. */
export function Composer({ mic, disabled, dark, onToggleMic, onSend, onOpenWhiteboard }: Props) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    onSend(value);
    setText("");
  };
  return (
    <form className={dark ? "composer dark-chat" : "composer"} onSubmit={submit}>
      <button type="button" className={`mic ${mic}`} onClick={onToggleMic} disabled={disabled || mic === "starting"}>
        <span className="dot" /> {MIC_LABEL[mic]}
      </button>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="…or type a question"
        disabled={disabled}
        aria-label="Message the tutor"
      />
      <button type="submit" disabled={disabled || !text.trim()}>
        Send
      </button>
      <button type="button" className="ghost" onClick={onOpenWhiteboard} disabled={disabled}>
        Whiteboard
      </button>
    </form>
  );
}
