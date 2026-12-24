// Slides made on request while the lesson goes on: extra slides, and redrawn ones. Each runs on the server
// and is polled to its end; several can run at once and none blocks the lesson.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ExtraSlideInfo } from "../api";
import { newestExtraAfter } from "../extraSlides";
import { REDO_POLL_MS, redoOutcome } from "../slideRedo";

export interface SlideBuild {
  key: string;
  label: string;
}

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function useSlideBuilds(projectId: string, { onExtra, onRedrawn, onError }: {
  onExtra: (extra: ExtraSlideInfo | undefined) => void;
  onRedrawn: (index: number) => void;
  onError: (message: string) => void;
}) {
  const [running, setRunning] = useState<SlideBuild[]>([]);
  const alive = useRef(true);
  const callbacks = useRef({ onExtra, onRedrawn, onError });
  callbacks.current = { onExtra, onRedrawn, onError };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(async (label: string, start: () => Promise<{ generation_id: string }>, done: () => Promise<void> | void) => {
    const key = `${label}:${Date.now()}`;
    setRunning((all) => [...all, { key, label }]);
    try {
      const { generation_id } = await start();
      for (;;) {
        await pause(REDO_POLL_MS);
        if (!alive.current) return;
        const status = await api.generationStatus(generation_id);
        const outcome = redoOutcome(status);
        if (outcome === "running") continue;
        if (outcome === "failed") throw new Error(status.error || "The slide couldn't be made.");
        await done();
        return;
      }
    } catch (err) {
      if (alive.current) callbacks.current.onError(err instanceof Error ? err.message : String(err));
    } finally {
      if (alive.current) setRunning((all) => all.filter((b) => b.key !== key));
    }
  }, []);

  const add = useCallback((after: number, request: string) =>
    run(`Adding a slide after ${after + 1}`, () => api.createExtra(projectId, after, request), async () => {
      const project = await api.getProject(projectId);
      callbacks.current.onExtra(newestExtraAfter(project.extra_slides ?? [], after));
    }), [projectId, run]);

  const redraw = useCallback((index: number, request: string) =>
    run(`Redrawing slide ${index + 1}`, () => api.redoSlide(projectId, index, request), () => callbacks.current.onRedrawn(index)),
  [projectId, run]);

  return { running, add, redraw };
}
