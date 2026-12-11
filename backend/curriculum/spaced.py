"""Spaced repetition scheduling: a pure SM-2 variant for review cards. No I/O.

Each rating moves a card's interval, ease and due time (``schedule``). The four
buttons show what each rating would do as short labels (``preview``). Cards from
a fresh lesson wait a day before their first review (``new_card_state``), so the
student is spaced, not crammed. ``backend.curriculum.review`` owns storage.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Literal

Rating = Literal["again", "hard", "good", "easy"]
RATINGS: tuple[Rating, ...] = ("again", "hard", "good", "easy")

START_EASE = 2.5
MIN_EASE = 1.3  # below this a card is reviewed too often to be worth keeping
EASE_STEP_AGAIN = 0.2
EASE_STEP_HARD = 0.15
EASE_STEP_EASY = 0.15
HARD_INTERVAL_FACTOR = 1.2
MIN_HARD_INTERVAL_DAYS = 1
FIRST_GOOD_DAYS = 1  # the second review of a card comes after one day, then three
SECOND_GOOD_DAYS = 3
FIRST_EASY_DAYS = 4  # "easy" on a new card skips the early steps entirely
EASY_BONUS = 1.3
RELEARN_MINUTES = 10  # a forgotten card comes back the same session
MAX_INTERVAL_DAYS = 365
FIRST_DUE_DAYS = 1  # new cards become due the day after they are created

SECONDS_PER_MINUTE = 60
MINUTES_PER_HOUR = 60
SECONDS_PER_DAY = 24 * MINUTES_PER_HOUR * SECONDS_PER_MINUTE
DAYS_PER_MONTH = 30


@dataclass(frozen=True)
class CardState:
    due_at: datetime  # timezone-aware
    interval_days: float = 0.0
    ease: float = START_EASE
    reps: int = 0
    lapses: int = 0


def new_card_state(now: datetime) -> CardState:
    return CardState(due_at=now + timedelta(days=FIRST_DUE_DAYS))


def schedule(state: CardState, rating: Rating, now: datetime) -> CardState:
    if rating == "again":
        return replace(
            state,
            reps=0,
            lapses=state.lapses + 1,
            ease=max(MIN_EASE, state.ease - EASE_STEP_AGAIN),
            interval_days=0.0,
            due_at=now + timedelta(minutes=RELEARN_MINUTES),
        )
    if rating == "hard":
        interval = min(MAX_INTERVAL_DAYS, max(MIN_HARD_INTERVAL_DAYS, state.interval_days * HARD_INTERVAL_FACTOR))
        return _review(state, now, interval, ease=max(MIN_EASE, state.ease - EASE_STEP_HARD))
    if rating == "good":
        if state.reps == 0:
            interval = FIRST_GOOD_DAYS
        elif state.reps == 1:
            interval = SECOND_GOOD_DAYS
        else:
            interval = _half_up(state.interval_days * state.ease)
        return _review(state, now, min(MAX_INTERVAL_DAYS, interval), ease=state.ease)
    # easy
    if state.reps == 0:
        interval = FIRST_EASY_DAYS
    else:
        interval = _half_up(state.interval_days * state.ease * EASY_BONUS)
    return _review(state, now, min(MAX_INTERVAL_DAYS, interval), ease=state.ease + EASE_STEP_EASY)


def _half_up(days: float) -> int:
    # Python's round() sends 32.5 to 32; a student expects the day count to round up.
    return math.floor(days + 0.5)


def _review(state: CardState, now: datetime, interval: float, ease: float) -> CardState:
    return replace(
        state,
        reps=state.reps + 1,
        ease=ease,
        interval_days=float(interval),
        due_at=now + timedelta(days=interval),
    )


def preview(state: CardState, now: datetime) -> dict[str, str]:
    """The label on each rating button: how long until the card comes back if rated that way."""
    return {rating: format_wait(schedule(state, rating, now).due_at - now) for rating in RATINGS}


def format_wait(delta: timedelta) -> str:
    seconds = max(0.0, delta.total_seconds())
    minutes = round(seconds / SECONDS_PER_MINUTE)
    if minutes < MINUTES_PER_HOUR:
        return f"{max(1, minutes)}m"
    if seconds < SECONDS_PER_DAY:
        return f"{round(seconds / (MINUTES_PER_HOUR * SECONDS_PER_MINUTE))}h"
    days = seconds / SECONDS_PER_DAY
    if days < DAYS_PER_MONTH:
        return f"{round(days)}d"
    return f"{round(days / DAYS_PER_MONTH)}mo"
