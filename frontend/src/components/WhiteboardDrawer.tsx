import { lazy, Suspense, useEffect, useRef, useState } from "react";
import "@excalidraw/excalidraw/index.css";

// Excalidraw is large; load it the first time the drawer opens.
const Excalidraw = lazy(() => import("@excalidraw/excalidraw").then((m) => ({ default: m.Excalidraw })));

type ExcalidrawAPI = {
  getSceneElements: () => readonly unknown[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
};

interface Props {
  open: boolean;
  onClose: () => void;
  onSend: (png: Blob) => Promise<void> | void;
}

/**
 * Pop-up whiteboard. "Show the tutor" exports the canvas as PNG; the server
 * attaches it to the next turn (and to every turn while the drawer is open,
 * which puts the tutor in WHITEBOARD_CRITIQUE mode).
 * Stays mounted once opened so the drawing survives closing the drawer.
 */
export function WhiteboardDrawer({ open, onClose, onSend }: Props) {
  const apiRef = useRef<ExcalidrawAPI | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const sceneVersion = useRef(0);
  useEffect(() => {
    if (open) setLoaded(true);
  }, [open]);

  const share = async () => {
    const api = apiRef.current;
    if (!api) return;
    const elements = api.getSceneElements();
    if (elements.length === 0) {
      setStatus("Draw something first.");
      return;
    }
    const { exportToBlob } = await import("@excalidraw/excalidraw");
    const blob = await exportToBlob({
      elements: elements as never,
      appState: { ...api.getAppState(), exportBackground: true, viewBackgroundColor: "#ffffff" } as never,
      files: api.getFiles() as never,
      mimeType: "image/png",
    });
    await onSend(blob);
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
        {loaded && (
          <Suspense fallback={<p className="muted">Loading whiteboard…</p>}>
            <Excalidraw
              excalidrawAPI={(api) => (apiRef.current = api as unknown as ExcalidrawAPI)}
              UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}
              onChange={(elements) => {
                // Excalidraw also fires onChange for pointer moves and UI state;
                // only clear the status when the drawing itself changed.
                const version = elements.reduce((sum, e) => sum + e.version, 0);
                if (version !== sceneVersion.current) {
                  sceneVersion.current = version;
                  setStatus(null);
                }
              }}
            />
          </Suspense>
        )}
      </div>
    </aside>
  );
}
