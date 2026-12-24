// Quiz cards inside the conversation: writes one when it's due, shows it once the tutor has finished and no
// question is open, and grades it in place. The rules for "due" are in quickChecks.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type Chapter, type ItemSubmission, type PublicAssignment } from "../api";
import type { TranscriptEntry } from "../session/transcript";
import type { Settings } from "../settings/schema";
import { dueSpan, kindFor, type Span } from "./quickChecks";

export interface CheckCard {
  status: "writing" | "ready" | "grading" | "failed";
  span: Span;
  assignment?: PublicAssignment;
  error?: string;
  skipped?: boolean;
}

interface Options {
  projectId: string;
  quizzes: Settings["quizzes"];
  /** False when there is no model to write questions with. */
  enabled: boolean;
  chapters: readonly Chapter[];
  /** The slide the last finished turn was about, and how many turns have finished. */
  taughtSlide: number | null;
  turnsCompleted: number;
  /** True while the tutor talks or thinks, or waits for an answer: a card would interrupt. */
  busy: boolean;
  editThread: (change: (entries: TranscriptEntry[]) => TranscriptEntry[]) => void;
  onGraded: () => void;
}

/** A pause before a card appears, so it doesn't cut in while the student is already moving on. */
const SETTLE_MS = 1500;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function useQuickChecks(o: Options) {
  const [cards, setCards] = useState<Record<string, CheckCard>>({});
  const taught = useRef(new Set<number>());
  const asked = useRef(new Set<number>());
  const written = useRef(0);
  const [queued, setQueued] = useState<string | null>(null); // written or being written, not shown yet
  const { projectId, quizzes, editThread } = o;

  const patch = useCallback((id: string, change: Partial<CheckCard>) => {
    setCards((all) => (all[id] ? { ...all, [id]: { ...all[id], ...change } } : all));
  }, []);

  const write = useCallback(async (id: string, span: Span, fresh: boolean) => {
    const kind = kindFor(quizzes.kind, written.current);
    written.current += 1;
    try {
      const assignment = await api.createQuickCheck(projectId, span.slide, span.since, kind, fresh);
      if (assignment.status === "graded") {
        // Answered on an earlier visit: nothing to ask again.
        setQueued((q) => (q === id ? null : q));
        setCards(({ [id]: _done, ...rest }) => rest);
        editThread((entries) => entries.filter((e) => e.id !== id));
        return;
      }
      patch(id, { status: "ready", assignment });
    } catch (err) {
      patch(id, { status: "failed", error: message(err) });
    }
  }, [editThread, patch, projectId, quizzes.kind]);

  const show = useCallback((id: string, slide: number) => {
    editThread((entries) =>
      entries.some((e) => e.id === id) ? entries : [...entries, { id, role: "check", text: "", slideIndex: slide }]);
  }, [editThread]);

  // A turn finished: note what was taught, and start writing as soon as a card is due, while the tutor is
  // still speaking, so it's ready by the time it can be shown.
  useEffect(() => {
    if (o.taughtSlide === null) return;
    taught.current.add(o.taughtSlide);
    if (!o.enabled || quizzes.where !== "chat" || queued) return;
    const span = dueSpan(taught.current, asked.current, o.taughtSlide, quizzes.every, o.chapters);
    if (!span) return;
    for (let s = span.since; s <= span.slide; s++) asked.current.add(s);
    const id = `check:${span.since}-${span.slide}:${Date.now()}`;
    setCards((all) => ({ ...all, [id]: { status: "writing", span } }));
    setQueued(id);
    void write(id, span, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per finished turn
  }, [o.turnsCompleted, o.taughtSlide]);

  const queuedCard = queued ? cards[queued] : undefined;
  useEffect(() => {
    if (!queued || !queuedCard || o.busy) return;
    if (queuedCard.status === "failed") {
      setQueued(null); // an automatic card that couldn't be written is not worth interrupting for
      return;
    }
    const timer = window.setTimeout(() => {
      show(queued, queuedCard.span.slide);
      setQueued(null);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [queued, queuedCard, o.busy, show]);

  /** The student asked for a question on this slide. */
  const askNow = useCallback((slide: number) => {
    if (queued) {
      show(queued, slide); // one is already written, or on its way
      setQueued(null);
      return;
    }
    asked.current.add(slide);
    const id = `check:${slide}:${Date.now()}`;
    const span = { since: slide, slide };
    setCards((all) => ({ ...all, [id]: { status: "writing", span } }));
    show(id, slide);
    void write(id, span, true);
  }, [queued, show, write]);

  const retry = useCallback((id: string) => {
    const card = cards[id];
    if (!card) return;
    patch(id, { status: "writing", error: undefined });
    void write(id, card.span, true);
  }, [cards, patch, write]);

  const { onGraded } = o;
  const submit = useCallback(async (id: string, answer: ItemSubmission) => {
    const assignment = cards[id]?.assignment;
    if (!assignment) return;
    patch(id, { status: "grading", error: undefined });
    try {
      const graded = await api.submit(projectId, assignment.assignment_id, { [assignment.items[0].id]: answer });
      patch(id, { status: "ready", assignment: graded });
      onGraded();
    } catch (err) {
      patch(id, { status: "ready", error: message(err) });
    }
  }, [cards, onGraded, patch, projectId]);

  const skip = useCallback((id: string, skipped: boolean) => patch(id, { skipped }), [patch]);

  /** The last card on screen that still wants an answer. */
  const openId = useMemo(() => {
    const open = Object.entries(cards).filter(([id, c]) =>
      id !== queued && !c.skipped && c.status !== "failed" && c.assignment?.status !== "graded");
    return open.length ? open[open.length - 1][0] : null;
  }, [cards, queued]);

  return { cards, openId, askNow, submit, skip, retry };
}

export type QuickChecks = ReturnType<typeof useQuickChecks>;
