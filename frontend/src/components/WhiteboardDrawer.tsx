import { useEffect, useRef, useState } from "react";
import type { PendingDiagram } from "../session/useTutorSession";
import { IconEye } from "./Icons";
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
 * The sketchpad: an Excalidraw canvas over the slide, for the student's sketches and tutor diagrams.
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
    setStatus(`Added: ${last.title}`);
    onPlaced(pending.map((d) => d.key));
  }, [ready, pending, onPlaced]);

  const share = async () => {
    const png = await canvas.current?.exportPng();
    if (!png) {
      setStatus("Draw something first.");
      return;
    }
    await onSend(png);
    setStatus("Sent. Say what you'd like checked.");
  };

  return (
    <aside className={`whiteboard ${open ? "open" : ""} ${translucent ? "translucent" : ""}`} aria-hidden={!open}>
      <header>
        <strong>Sketchpad</strong>
        <span className="muted small" role="status">{status}</span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          aria-label="See the slide through it"
          aria-pressed={translucent}
          onClick={() => setTranslucent((t) => !t)}
          title="See the slide through it"
        >
          <IconEye size={18} />
        </button>
        <button type="button" className="btn compact primary" onClick={() => void share()}>
          Show the tutor
        </button>
        <button type="button" className="btn compact quiet" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="canvas">
        {loaded && (
          <WhiteboardCanvas
            ref={canvas}
            onReady={() => setReady(true)}
            onDrawingChange={() => setStatus((s) => (s?.startsWith("Added") ? s : null))}
          />
        )}
      </div>
    </aside>
  );
}
