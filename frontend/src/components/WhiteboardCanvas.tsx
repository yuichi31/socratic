import { forwardRef, lazy, Suspense, useImperativeHandle, useRef } from "react";
import "@excalidraw/excalidraw/index.css";
import { useDark } from "../ui/useDark";
import { placeBeside, type SceneElement, type SceneFiles } from "../whiteboard/diagrams";

// Excalidraw is large; it loads the first time any canvas mounts.
const Excalidraw = lazy(() => import("@excalidraw/excalidraw").then((m) => ({ default: m.Excalidraw })));

const ON_THE_PAGE = { appState: { viewBackgroundColor: "transparent" } }; // its own white would be a hole in a dark page

type ExcalidrawAPI = {
  getSceneElements: () => readonly SceneElement[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
  updateScene: (scene: { elements: readonly unknown[] }) => void;
  addFiles: (files: unknown[]) => void;
  scrollToContent: (target?: readonly unknown[], opts?: { fitToContent?: boolean; animate?: boolean }) => void;
};

export interface WhiteboardHandle {
  /** PNG of the current drawing, or null when the canvas is empty. */
  exportPng: () => Promise<Blob | null>;
  /** Add elements (e.g. a tutor diagram) beside the current drawing and scroll to them. */
  addElements: (elements: readonly SceneElement[], files: SceneFiles) => void;
}

interface Props {
  /** Called when the drawing itself changes (not on pointer moves or UI state). */
  onDrawingChange?: () => void;
  /** Called once the canvas is ready to take elements. */
  onReady?: () => void;
}

/**
 * One Excalidraw canvas with PNG export. Used by the tutor's whiteboard drawer,
 * whiteboard-challenge items and the final exam's teach-back.
 */
export const WhiteboardCanvas = forwardRef<WhiteboardHandle, Props>(function WhiteboardCanvas(
  { onDrawingChange, onReady },
  ref,
) {
  const apiRef = useRef<ExcalidrawAPI | null>(null);
  const version = useRef(0), dark = useDark();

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
    addElements: (elements, files) => {
      const api = apiRef.current;
      if (!api) return;
      const fileList = Object.values(files);
      if (fileList.length) api.addFiles(fileList);
      const existing = api.getSceneElements().filter((e) => !(e as { isDeleted?: boolean }).isDeleted);
      const placed = placeBeside(existing, elements);
      api.updateScene({ elements: [...api.getSceneElements(), ...placed] });
      api.scrollToContent(placed, { fitToContent: true, animate: true });
    },
  }));

  return (
    <div className="whiteboard-canvas">
      <Suspense fallback={<p className="muted">Loading whiteboard…</p>}>
        <Excalidraw
          excalidrawAPI={(api: unknown) => {
            apiRef.current = api as ExcalidrawAPI;
            onReady?.();
          }}
          theme={dark ? "dark" : "light"}
          initialData={ON_THE_PAGE}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}
          onChange={(elements: readonly { version: number }[]) => {
            // Excalidraw fires onChange for pointer moves and UI state too; react
            // only when the drawing itself changed.
            const v = elements.reduce((sum: number, e: { version: number }) => sum + e.version, 0);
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
