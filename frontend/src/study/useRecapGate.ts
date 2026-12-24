// Chapter quizzes ("After chapters" in settings): at a breakpoint, the next move opens that stretch's recap
// first. Also holds a move to a slide that is still being drawn, and continues once it is saved.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ProjectDetail, type PublicAssignment } from "../api";
import { isPending } from "../progressive";
import type { JobView } from "../session/jobs";

interface Options {
  projectId: string;
  enabled: boolean;
  project: ProjectDetail | null;
  assignments: PublicAssignment[];
  jobs: JobView[];
  slideIndex: number;
  totalSlides: number;
  turnsCompleted: number;
  /** The tutor is thinking or speaking. */
  busy: boolean;
  autoAdvance: boolean;
  goToSlide: (index: number) => void;
  refresh: () => Promise<void>;
  open: (assignmentId: string) => void;
}

const FAILED = "The questions couldn't be written.";

export function useRecapGate(o: Options) {
  const seen = useRef(new Set<number>()); // breakpoints already opened this visit
  const [waitingFor, setWaitingFor] = useState<number | null>(null); // breakpoint whose recap is being written
  const [error, setError] = useState<string | null>(null);
  const [waitingSlide, setWaitingSlide] = useState<number | null>(null);
  const { projectId, project, assignments, open, refresh, slideIndex, goToSlide } = o;

  const breakpoints = new Set((project?.syllabus ?? []).flatMap((c) => c.recap_after ?? []));
  const recapAt = (slide: number) =>
    assignments.filter((a) => a.kind === "recap" && a.slide_range?.[1] === slide).at(-1);
  const job = [...o.jobs].reverse().find((j) => j.kind === "prepare_recap");
  const preparing = job?.status === "dispatched";
  const jobFailed = job?.status === "failed" || job?.status === "cancelled";

  /** Called before moving forward from a slide; true holds the move. */
  const hold = useCallback((from: number): boolean => {
    if (o.enabled && breakpoints.has(from) && !seen.current.has(from)) {
      const recap = recapAt(from);
      if (recap?.status === "open") {
        seen.current.add(from);
        open(recap.assignment_id);
        return true;
      }
      if (!recap && preparing) {
        seen.current.add(from);
        setError(null);
        setWaitingFor(from);
        return true;
      }
    }
    if (isPending(from + 1, project?.pending_slides)) {
      setWaitingSlide(from + 1);
      return true;
    }
    return false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- derived from these
  }, [o.enabled, project, assignments, preparing, open]);

  // The slide the student was held on is saved: continue there, or just drop the notice.
  useEffect(() => {
    if (waitingSlide === null) return;
    if (slideIndex !== waitingSlide - 1) {
      setWaitingSlide(null);
      return;
    }
    if (isPending(waitingSlide, project?.pending_slides)) return;
    setWaitingSlide(null);
    if (o.autoAdvance) goToSlide(waitingSlide);
  }, [waitingSlide, project?.pending_slides, slideIndex, o.autoAdvance, goToSlide]);

  // The recap being waited for arrived, or failed.
  const arrived = waitingFor === null ? undefined : recapAt(waitingFor);
  useEffect(() => {
    if (waitingFor === null) return;
    const finish = (id: string) => {
      setError(null);
      setWaitingFor(null);
      open(id);
    };
    if (arrived) return finish(arrived.assignment_id);
    if (jobFailed) return setError(FAILED);
    if (preparing) return;
    let cancelled = false;
    void (async () => {
      try {
        await refresh();
        const list = await api.listAssignments(projectId);
        if (cancelled) return;
        const found = list.filter((a) => a.kind === "recap" && a.slide_range?.[1] === waitingFor).at(-1);
        if (found) finish(found.assignment_id);
        else setError(FAILED);
      } catch {
        if (!cancelled) setError(FAILED);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [waitingFor, arrived, preparing, jobFailed, projectId, refresh, open]);

  const retry = async () => {
    if (waitingFor === null) return;
    setError(null);
    try {
      const recap = await api.createRecap(projectId, waitingFor);
      await refresh();
      setWaitingFor(null);
      open(recap.assignment_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // The last slide was taught: its recap opens without a next move.
  const lastSlide = o.totalSlides > 0 && slideIndex === o.totalSlides - 1;
  const turnsAtArrival = useRef(0);
  useEffect(() => {
    turnsAtArrival.current = o.turnsCompleted;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the slide changes
  }, [slideIndex]);
  useEffect(() => {
    if (lastSlide && o.turnsCompleted > turnsAtArrival.current && !o.busy) hold(slideIndex);
  }, [lastSlide, o.turnsCompleted, o.busy, slideIndex, hold]);

  return { hold, waitingSlide, waitingFor, error, retry, dismiss: () => setWaitingFor(null) };
}
