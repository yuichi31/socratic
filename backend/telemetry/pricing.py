"""Dated Gemini price table (USD per 1M tokens, paid tier, standard service).

Prices change often (several models doubled on 2026-12-01 or 2027-01-01), so
every entry carries the date it took effect; ``price_for`` picks the one in
force on the day of the call. A model missing here is logged with cost
``None`` rather than guessed. Update this table when Google changes prices:
https://ai.google.dev/gemini-api/docs/pricing

Speech: audio is billed at 25 tokens per second. For STT the input price is
the audio-input rate; for TTS the output price is the audio-output rate.

Search grounding is not priced here: the paid tier includes 5,000 grounded
prompts a month free, then $14 per 1,000 search queries. Grounded calls are
counted (``search_queries``) so that can be checked.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Optional

from backend.llm.schemas import TokenUsage

AUDIO_TOKENS_PER_SECOND = 25


@dataclass(frozen=True)
class Price:
    input: float
    output: float  # includes thinking tokens
    cached_input: Optional[float] = None


# model -> [(effective_from, price)], oldest first
PRICES: dict[str, list[tuple[date, Price]]] = {
    "gemini-4-carbon": [(date(2026, 11, 10), Price(2.00, 10.00, 0.10)), (date(2026, 12, 1), Price(4.00, 20.00, 0.20))],
    "gemini-4-argon": [(date(2026, 10, 13), Price(2.00, 10.00, 0.10)), (date(2026, 12, 1), Price(4.00, 20.00, 0.20))],
    "gemini-4-neon": [(date(2026, 11, 18), Price(3.00, 15.00, 0.15))],
    "gemini-4-hydrogen": [(date(2026, 11, 12), Price(1.50, 7.50, 0.075))],
    "gemini-3.8-flash": [(date(2026, 9, 2), Price(0.75, 3.75, 0.075)), (date(2027, 1, 1), Price(1.50, 7.50, 0.15))],
    "gemini-3.6-flash": [(date(2026, 7, 21), Price(0.75, 3.75, 0.075)), (date(2027, 1, 1), Price(1.50, 7.50, 0.15))],
    "gemini-3.5-flash-lite": [(date(2026, 7, 21), Price(0.30, 2.50, 0.03))],
    "gemini-3.5-transcribe": [(date(2026, 8, 26), Price(2.00, 12.00))],
    "gemini-3.8-flash-tts": [(date(2026, 9, 22), Price(0.50, 9.00)), (date(2027, 1, 1), Price(1.00, 18.00))],
    "gemini-3.8-flash-lite-tts": [(date(2026, 9, 22), Price(0.50, 6.00)), (date(2027, 1, 1), Price(1.00, 12.00))],
}


def price_for(model: str, on: date) -> Optional[Price]:
    current: Optional[Price] = None
    for effective, price in PRICES.get(model, []):
        if effective <= on:
            current = price
    return current


def cost_usd(model: str, tokens: Optional[TokenUsage], on: date) -> Optional[float]:
    price = price_for(model, on)
    if price is None or tokens is None:
        return None
    cached = tokens.cached_tokens if price.cached_input is not None else 0
    fresh_input = max(tokens.input_tokens - cached, 0)
    total = fresh_input * price.input + (tokens.output_tokens + tokens.thinking_tokens) * price.output
    if cached:
        total += cached * (price.cached_input or 0)
    return total / 1_000_000
