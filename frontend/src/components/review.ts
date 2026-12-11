// Pure helpers for the review session: which card is on screen and how keys map to ratings.
import type { Rating, ReviewCard } from "../api";

/** The card at this position of the queue, or null once the queue is finished. */
export function nextCard(queue: ReviewCard[], position: number): ReviewCard | null {
  return position >= 0 && position < queue.length ? queue[position] : null;
}

/** The progress line, e.g. "3 / 12": the card being answered out of the whole queue. */
export function progressLabel(position: number, total: number): string {
  return `${Math.min(position + 1, total)} / ${total}`;
}

// Keys 1-4 rate a card; the order matches the buttons, from "Again" to "Easy".
const RATING_KEYS: Record<string, Rating> = { "1": "again", "2": "hard", "3": "good", "4": "easy" };

export function ratingForKey(key: string): Rating | null {
  return RATING_KEYS[key] ?? null;
}
