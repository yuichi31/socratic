// Building a lecture: starts it, follows its progress, and survives a reload while it runs.
//
// The lecture can be opened as soon as its first slides are saved ("ready"); the rest are drawn while the
// student learns. Nothing opens by itself: the screen offers "Let's go" once it's ready.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type GenerateRequest, type GenerationStatus, type ProjectDetail } from "../api";

const POLL_MS = 1500;
const ACTIVE_KEY = "socratic:activeGeneration";

const remember = (id: string | null) => {
  try {
    if (id) sessionStorage.setItem(ACTIVE_KEY, id);
    else sessionStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* storage blocked */
  }
};
const remembered = () => {
  try {
    return sessionStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface LectureBuild {
  status: GenerationStatus | null;
  /** The plan, once it exists: its chapters and refreshers are worth reading while slides are drawn. */
  plan: ProjectDetail | null;
  running: boolean;
  error: string | null;
  start: (request: GenerateRequest) => void;
  /** Try the last request once more. */
  retry: () => void;
  reset: () => void;
}

/** `fresh`: don't pick up a build that was running before. */
export function useLectureBuild(fresh = false): LectureBuild {
  const [id, setId] = useState<string | null>(fresh ? null : remembered);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState<GenerationStatus | null>(null);
  const [plan, setPlan] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const planFor = useRef<string | null>(null);
  const last = useRef<GenerateRequest | null>(null);

  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await api.generationStatus(id);
        if (stopped) return;
        setStatus(next);
        if (next.project_id && planFor.current !== next.project_id) {
          planFor.current = next.project_id;
          void api.getProject(next.project_id).then((p) => !stopped && setPlan(p)).catch(() => undefined);
        }
        if (next.stage === "failed" && !next.ready) throw new Error(next.error || "The lecture couldn't be built.");
        if (next.ready || next.stage === "done") {
          remember(null);
          return;
        }
        timer = window.setTimeout(poll, POLL_MS);
      } catch (err) {
        if (stopped) return;
        remember(null);
        setId(null);
        setStatus(null);
        setError(message(err));
      }
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [id]);

  const start = useCallback((request: GenerateRequest) => {
    last.current = request;
    setError(null);
    setStatus(null);
    setPlan(null);
    planFor.current = null;
    setStarting(true);
    api.generateProject(request)
      .then(({ generation_id }) => {
        remember(generation_id);
        setId(generation_id);
      })
      .catch((err) => setError(message(err)))
      .finally(() => setStarting(false));
  }, []);

  const reset = useCallback(() => {
    remember(null);
    setId(null);
    setStatus(null);
    setPlan(null);
    setError(null);
  }, []);

  const retry = useCallback(() => last.current && start(last.current), [start]);

  return { status, plan, running: starting || id !== null, error, start, retry, reset };
}
