import { forwardRef, lazy, Suspense, useImperativeHandle, useRef } from "react";
import "@excalidraw/excalidraw/index.css";

// Excalidraw is large; it loads the first time any canvas mounts.
const Excalidraw = lazy(() => import("@excalidraw/excalidraw").then((m) => ({ default: m.Excalidraw })));

type ExcalidrawAPI = {
  getSceneElements: () => readonly { version: number }[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
};

export interface WhiteboardHandle {
  /** PNG of the current drawing, or null when the canvas is empty. */
  exportPng: () => Promise<Blob | null>;
}

interface Props {
  /** Called when the drawing itself changes (not on pointer moves or UI state). */
  onDrawingChange?: () => void;
}

/**
 * One Excalidraw canvas with PNG export. Used by the tutor's whiteboard drawer,
 * whiteboard-challenge items and the final exam's teach-back.
 */
export const WhiteboardCanvas = forwardRef<WhiteboardHandle, Props>(function WhiteboardCanvas({ onDrawingChange }, ref) {
  const apiRef = useRef<ExcalidrawAPI | null>(null);
  const version = useRef(0);

  useImperativeHandle(ref, () => ({
    exportPng: async () => {
      const api = apiRef.current;
      const elements = api?.getSceneElements() ?? [];
      if (!api || elements.length === 0) return null;
      const { exportToBlob } = await import("@excalidraw/excalidraw");
      return exportToBlob({
        elements: elements as never,
        appState: { ...api.getAppState(), exportBackground: true, viewBackgroundColor: "#ffffff" } as never,
        files: api.getFiles() as never,
        mimeType: "image/png",
      });
    },
  }));

  return (
    <div className="whiteboard-canvas">
      <Suspense fallback={<p className="muted">Loading whiteboard…</p>}>
        <Excalidraw
          excalidrawAPI={(api) => (apiRef.current = api as unknown as ExcalidrawAPI)}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}
          onChange={(elements) => {
            // Excalidraw fires onChange for pointer moves and UI state too; react
            // only when the drawing itself changed.
            const v = elements.reduce((sum, e) => sum + e.version, 0);
            if (v !== version.current) {
              version.current = v;
              onDrawingChange?.();
            }
          }}
        />
      </Suspense>
    </div>
  );
});
