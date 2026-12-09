import { useEffect, useRef, useState } from "react";
import type { PendingDiagram } from "../session/useTutorSession";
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
 * Pop-up whiteboard for talking with the tutor. "Show the tutor" sends a PNG
 * snapshot; while the drawer is open for sketching the tutor is in
 * WHITEBOARD_CRITIQUE mode, so the sketch goes with every turn. Tutor diagrams
 * are placed beside the drawing as editable shapes. Stays mounted once opened,
 * so the drawing survives closing the drawer.
 */
export function WhiteboardDrawer({ open, onClose, onSend, pending, onPlaced }: Props) {
  const canvas = useRef<WhiteboardHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (open || pending.length) setLoaded(true);
  }, [open, pending.length]);

  // Place tutor diagrams once the canvas can take them.
  useEffect(() => {
    if (!ready || pending.length === 0 || !canvas.current) return;
    for (const diagram of pending) canvas.current.addElements(diagram.rendered.elements, diagram.rendered.files);
    const last = pending[pending.length - 1];
    setStatus(`Tutor added: ${last.title}${last.caption ? ` - ${last.caption}` : ""}`);
    onPlaced(pending.map((d) => d.key));
  }, [ready, pending, onPlaced]);

  const share = async () => {
    const png = await canvas.current?.exportPng();
    if (!png) {
      setStatus("Draw something first.");
      return;
    }
    await onSend(png);
    setStatus("Sent. Ask the tutor about it.");
  };

  return (
    <aside className={`whiteboard ${open ? "open" : ""}`} aria-hidden={!open}>
      <header>
        <strong>Whiteboard</strong>
        <span className="muted">{status}</span>
        <div className="spacer" />
        <button onClick={share}>Show the tutor</button>
        <button className="ghost" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="canvas">
        {loaded && <WhiteboardCanvas ref={canvas} onReady={() => setReady(true)} onDrawingChange={() => setStatus((s) => (s?.startsWith("Tutor added") ? s : null))} />}
      </div>
    </aside>
  );
}
