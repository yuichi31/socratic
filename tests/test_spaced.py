"""The spaced repetition scheduler: each rating from new, young and mature cards, the ease floor, the caps, and labels."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend.curriculum.spaced import (
    EASY_BONUS,
    FIRST_DUE_DAYS,
    MAX_INTERVAL_DAYS,
    MIN_EASE,
    START_EASE,
    CardState,
    format_wait,
    new_card_state,
    preview,
    schedule,
)

NOW = datetime(2027, 1, 10, 9, 0, tzinfo=timezone.utc)


def days(n: float) -> timedelta:
    return timedelta(days=n)


NEW = CardState(due_at=NOW)
YOUNG = CardState(due_at=NOW, interval_days=1, ease=2.5, reps=1)
MATURE = CardState(due_at=NOW, interval_days=10, ease=2.5, reps=3)


def test_new_cards_wait_a_day_before_their_first_review():
    state = new_card_state(NOW)
    assert state.due_at == NOW + days(FIRST_DUE_DAYS) and state.reps == 0 and state.ease == START_EASE


@pytest.mark.parametrize(
    "start, rating, interval, ease, reps, lapses, due_in",
    [
        # new card
        (NEW, "again", 0, 2.3, 0, 1, timedelta(minutes=10)),
        (NEW, "hard", 1, 2.35, 1, 0, days(1)),
        (NEW, "good", 1, 2.5, 1, 0, days(1)),
        (NEW, "easy", 4, 2.65, 1, 0, days(4)),
        # young card (one successful review so far)
        (YOUNG, "again", 0, 2.3, 0, 1, timedelta(minutes=10)),
        (YOUNG, "hard", 1.2, 2.35, 2, 0, days(1.2)),
        (YOUNG, "good", 3, 2.5, 2, 0, days(3)),
        (YOUNG, "easy", 3, 2.65, 2, 0, days(3)),  # round(1 * 2.5 * 1.3) = 3.25 -> 3
        # mature card
        (MATURE, "again", 0, 2.3, 0, 1, timedelta(minutes=10)),
        (MATURE, "hard", 12, 2.35, 4, 0, days(12)),
        (MATURE, "good", 25, 2.5, 4, 0, days(25)),
        (MATURE, "easy", 33, 2.65, 4, 0, days(33)),  # round(10 * 2.5 * 1.3) = 32.5 -> 33, half up
    ],
)
def test_each_rating_from_each_state(start, rating, interval, ease, reps, lapses, due_in):
    result = schedule(start, rating, NOW)
    assert result.interval_days == pytest.approx(interval)
    assert result.ease == pytest.approx(ease)
    assert result.reps == reps and result.lapses == lapses
    assert result.due_at == NOW + due_in


def test_a_lapse_resets_the_repetition_count_but_keeps_the_card():
    forgotten = schedule(MATURE, "again", NOW)
    assert forgotten.reps == 0 and forgotten.lapses == 1
    relearned = schedule(forgotten, "good", NOW)
    assert relearned.interval_days == 1 and relearned.reps == 1  # back to the first step


def test_ease_never_falls_below_the_floor():
    low = CardState(due_at=NOW, interval_days=5, ease=MIN_EASE, reps=2)
    assert schedule(low, "hard", NOW).ease == MIN_EASE
    assert schedule(low, "again", NOW).ease == MIN_EASE
    almost = CardState(due_at=NOW, interval_days=5, ease=MIN_EASE + 0.1, reps=2)
    assert schedule(almost, "again", NOW).ease == MIN_EASE


def test_intervals_are_capped_for_every_rating():
    long = CardState(due_at=NOW, interval_days=340, ease=2.5, reps=5)  # 340 * 1.2 and 340 * 2.5 both exceed the cap
    for rating in ("hard", "good", "easy"):
        assert schedule(long, rating, NOW).interval_days == MAX_INTERVAL_DAYS
    assert schedule(long, "easy", NOW).due_at == NOW + days(MAX_INTERVAL_DAYS)


def test_easy_bonus_applies_only_after_the_first_review():
    assert EASY_BONUS > 1
    first = schedule(NEW, "easy", NOW)
    second = schedule(first, "easy", NOW)
    assert first.interval_days == 4 and second.interval_days == round(4 * 2.65 * EASY_BONUS)


def test_labels_for_the_four_buttons():
    assert preview(new_card_state(NOW), NOW) == {"again": "10m", "hard": "1d", "good": "1d", "easy": "4d"}
    assert preview(MATURE, NOW) == {"again": "10m", "hard": "12d", "good": "25d", "easy": "1mo"}  # 33 days
    long = CardState(due_at=NOW, interval_days=60, ease=2.5, reps=6)
    assert preview(long, NOW)["good"] == "5mo"


@pytest.mark.parametrize(
    "delta, label",
    [(timedelta(seconds=30), "1m"), (timedelta(minutes=10), "10m"), (timedelta(hours=3), "3h"),
     (days(1), "1d"), (days(29), "29d"), (days(30), "1mo"), (days(60), "2mo")],
)
def test_format_wait(delta, label):
    assert format_wait(delta) == label
