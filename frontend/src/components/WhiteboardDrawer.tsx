import { useEffect, useRef, useState } from "react";
import { WhiteboardCanvas, type WhiteboardHandle } from "./WhiteboardCanvas";

interface Props {
  open: boolean;
  onClose: () => void;
  onSend: (png: Blob) => Promise<void> | void;
}

/**
 * Pop-up whiteboard for talking with the tutor. "Show the tutor" sends a PNG
 * snapshot; while the drawer is open the tutor is in WHITEBOARD_CRITIQUE mode,
 * so the sketch goes with every turn. Stays mounted once opened, so the drawing
 * survives closing the drawer.
 */
export function WhiteboardDrawer({ open, onClose, onSend }: Props) {
  const canvas = useRef<WhiteboardHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (open) setLoaded(true);
  }, [open]);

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
      <div className="canvas">{loaded && <WhiteboardCanvas ref={canvas} onDrawingChange={() => setStatus(null)} />}</div>
    </aside>
  );
}
