import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, RATINGS, type Rating, type ReviewCard } from "../api";
import { RichText } from "../text/RichText";
import { Dialog } from "../ui/controls";
import { nextCard, progressLabel, ratingForKey } from "./review";

/** Cards per batch: enough for a short sitting, small enough that the queue stays focused. */
const BATCH_SIZE = 20;

const RATING_LABELS: Record<Rating, string> = { again: "Forgot", hard: "Barely", good: "Got it", easy: "Easy" };

interface Props {
  /** One deck's cards, or null for every deck. */
  projectId: string | null;
  title: string;
  onClose: () => void;
  /** Called after each rating, so the due counts can refresh. */
  onChanged?: () => void;
}

type Load = { status: "loading" } | { status: "ready"; cards: ReviewCard[]; dueCount: number } | { status: "error"; message: string };

/** Card flip review: front, Show answer, back, then rate. Space reveals; 1-4 rate; Escape closes. */
/** Older cards start with the name of the idea, which is already shown above them. */
export function frontText({ front, concept }: Pick<ReviewCard, "front" | "concept">): string {
  return concept && front.startsWith(`${concept}: `) ? front.slice(concept.length + 2) : front;
}

export function ReviewSession({ projectId, title, onClose, onChanged }: Props) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [position, setPosition] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBatch = useCallback(() => {
    setLoad({ status: "loading" });
    setPosition(0);
    setRevealed(false);
    api
      .reviewDue(projectId, BATCH_SIZE)
      .then((due) => setLoad({ status: "ready", cards: due.cards, dueCount: due.due_count }))
      .catch((e) => setLoad({ status: "error", message: String(e) }));
  }, [projectId]);

  useEffect(() => {
    fetchBatch();
  }, [fetchBatch]);

  const queue = load.status === "ready" ? load.cards : [];
  const card = nextCard(queue, position);

  const reveal = useCallback(() => {
    if (card) setRevealed(true);
  }, [card]);

  const rate = useCallback(
    async (rating: Rating) => {
      if (!card || !revealed || busy) return;
      setBusy(true);
      setError(null);
      try {
        await api.gradeCard(card.card_id, rating);
        setPosition((p) => p + 1);
        setRevealed(false);
        onChanged?.();
      } catch (e) {
        setError(`Could not save that rating: ${String(e)}`);
      } finally {
        setBusy(false);
      }
    },
    [card, revealed, busy, onChanged],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (e.key === " " && card && !revealed) {
        e.preventDefault();
        reveal();
        return;
      }
      const rating = ratingForKey(e.key);
      if (rating && revealed) {
        e.preventDefault();
        void rate(rating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, revealed, reveal, rate]);

  let body: ReactNode;
  if (load.status === "loading") {
    body = <p className="muted" role="status">Getting your cards</p>;
  } else if (load.status === "error") {
    body = <p className="error-text">Your cards couldn't be loaded. {load.message}</p>;
  } else if (!card) {
    const reviewed = queue.length;
    const remaining = load.dueCount - reviewed;
    body = (
      <>
        <p className="wrap-line">
          {reviewed === 0 ? "Nothing is due today. Cards come back on the day you're about to forget them." : `${reviewed} card${reviewed === 1 ? "" : "s"} done. Each one comes back when it's due.`}
        </p>
        <div className="dialog-actions">
          {remaining > 0 && <button type="button" className="btn" onClick={fetchBatch}>{Math.min(remaining, BATCH_SIZE)} more</button>}
          <button type="button" className="btn primary" onClick={onClose}>Done</button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <div className="review-meta">
          <span>{card.concept || card.project_title}</span>
          <span className="tabular">{progressLabel(position, queue.length)}</span>
        </div>
        <div className="review-face">
          <p className="review-front"><RichText text={frontText(card)} /></p>
          {revealed && <p className="review-back"><RichText text={card.back} /></p>}
        </div>
        {revealed ? (
          <div className="review-ratings" role="group" aria-label="How well did you remember it?">
            {RATINGS.map((rating) => (
              <button key={rating} type="button" className="btn" disabled={busy} onClick={() => void rate(rating)}>
                <span>{RATING_LABELS[rating]}</span>
                <span>{card.previews[rating]}</span>
              </button>
            ))}
          </div>
        ) : (
          <button type="button" className="btn primary" data-autofocus onClick={reveal}>Show the answer <kbd>Space</kbd></button>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
      </>
    );
  }
  return <Dialog title={title} onClose={onClose}><div className="review">{body}</div></Dialog>;
}
