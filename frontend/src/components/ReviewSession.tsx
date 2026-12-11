import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, RATINGS, type Rating, type ReviewCard } from "../api";
import { IconX } from "./Icons";
import { nextCard, progressLabel, ratingForKey } from "./review";

/** Cards per batch: enough for a short sitting, small enough that the queue stays focused. */
const BATCH_SIZE = 20;

const RATING_LABELS: Record<Rating, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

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
      if (e.key === "Escape") {
        onClose();
        return;
      }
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
  }, [card, revealed, reveal, rate, onClose]);

  let body: ReactNode;
  if (load.status === "loading") {
    body = <p className="muted small">Loading cards…</p>;
  } else if (load.status === "error") {
    body = <p className="review-error small">Could not load review cards: {load.message}</p>;
  } else if (!card) {
    const reviewed = queue.length;
    const remaining = load.dueCount - reviewed;
    body = (
      <div className="review-done">
        <h3>All caught up</h3>
        <p className="muted small">
          {reviewed === 0 ? "Nothing is due right now." : `You reviewed ${reviewed} card${reviewed === 1 ? "" : "s"}.`}
        </p>
        {remaining > 0 && (
          <button type="button" onClick={fetchBatch}>
            Next {Math.min(remaining, BATCH_SIZE)} due
          </button>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <div className="review-meta mono small">
          <span>{progressLabel(position, queue.length)}</span>
          <span>{card.project_title}</span>
          {card.concept && <span>{card.concept}</span>}
        </div>
        <div className="review-face">
          <p className="review-front">{card.front}</p>
          {revealed ? (
            <div className="review-back">
              <p>{card.back}</p>
            </div>
          ) : (
            <button type="button" className="review-show ghost" onClick={reveal}>
              Show answer <kbd className="review-kbd">Space</kbd>
            </button>
          )}
        </div>
        {revealed && (
          <div className="review-ratings" role="group" aria-label="How well did you recall it?">
            {RATINGS.map((rating, i) => (
              <button
                key={rating}
                type="button"
                className={`review-rate rate-${rating}`}
                disabled={busy}
                onClick={() => void rate(rating)}
              >
                <span>{RATING_LABELS[rating]}</span>
                <span className="mono small">{card.previews[rating]}</span>
                <kbd className="review-kbd">{i + 1}</kbd>
              </button>
            ))}
          </div>
        )}
        {error && <p className="review-error small">{error}</p>}
      </>
    );
  }

  // Portalled to the body: an ancestor with a transform or backdrop filter would otherwise trap the overlay.
  return createPortal(
    <div
      className="modal-backdrop review-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="review-modal" role="dialog" aria-modal="true" aria-label={`Review: ${title}`}>
        <header className="modal-head">
          <div>
            <span className="eyebrow">Due today</span>
            <h2>{title}</h2>
          </div>
          <button type="button" className="ghost icon-btn" onClick={onClose} aria-label="Close review">
            <IconX size={14} />
          </button>
        </header>
        {body}
      </section>
    </div>,
    document.body,
  );
}
