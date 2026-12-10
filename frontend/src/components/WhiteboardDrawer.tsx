import { useEffect, useRef, useState } from "react";
import type { PendingDiagram } from "../session/useTutorSession";
import { IconArrowUpRight, IconEye, IconWhiteboard, IconX } from "./Icons";
import { WhiteboardCanvas, type WhiteboardHandle } from "./WhiteboardCanvas";

interface Props {
  open: boolean;
  onClose: () => void;
  onSend: (png: Blob) => Promise<void> | void;
  /** Tutor diagrams waiting to be placed on the board. */
  pending: PendingDiagram[];
  onPlaced: (keys: string[]) => void;
}

/**
 * Slide-pane whiteboard overlay for Excalidraw sketches & professor diagrams.
 * Confined to the left pane so the conversation stays visible on the right.
 */
export function WhiteboardDrawer({ open, onClose, onSend, pending, onPlaced }: Props) {
  const canvas = useRef<WhiteboardHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [translucent, setTranslucent] = useState(false);

  useEffect(() => {
    if (open || pending.length) setLoaded(true);
  }, [open, pending.length]);

  // Place tutor diagrams once the canvas can take them.
  useEffect(() => {
    if (!ready || pending.length === 0 || !canvas.current) return;
    for (const diagram of pending) canvas.current.addElements(diagram.rendered.elements, diagram.rendered.files);
    const last = pending[pending.length - 1];
    setStatus(`Professor added: ${last.title}${last.caption ? ` - ${last.caption}` : ""}`);
    onPlaced(pending.map((d) => d.key));
  }, [ready, pending, onPlaced]);

  const share = async () => {
    const png = await canvas.current?.exportPng();
    if (!png) {
      setStatus("Draw something first.");
      return;
    }
    await onSend(png);
    setStatus("Sent. Ask the professor about it.");
  };

  return (
    <aside className={`whiteboard ${open ? "open" : ""} ${translucent ? "translucent" : ""}`} aria-hidden={!open}>
      <header>
        <strong className="wb-title">
          <IconWhiteboard size={15} /> Whiteboard
        </strong>
        <span className="muted small">{status}</span>
        <div className="spacer" />
        <button
          type="button"
          className={translucent ? "ghost small toggle-pill on" : "ghost small toggle-pill"}
          aria-pressed={translucent}
          onClick={() => setTranslucent((t) => !t)}
          title="Make whiteboard translucent to peek at slide behind it"
        >
          <IconEye size={14} /> Peek
        </button>
        <button onClick={share}>
          <IconArrowUpRight size={14} /> Show the tutor
        </button>
        <button className="ghost" onClick={onClose}>
          <IconX size={14} /> Close
        </button>
      </header>
      <div className="canvas">
        {loaded && (
          <WhiteboardCanvas
            ref={canvas}
            onReady={() => setReady(true)}
            onDrawingChange={() => setStatus((s) => (s?.startsWith("Professor added") ? s : null))}
          />
        )}
      </div>
    </aside>
  );
}
