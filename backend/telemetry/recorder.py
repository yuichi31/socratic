"""Records every model and speech call, and every voice turn's timings.

Rows go to SQLite (``model_calls``, ``turn_metrics``) so cost and latency can
be checked across sessions; ``session_totals`` / ``project_usage`` aggregate
them for the UI. Calls made on a free-tier key are stored at cost 0. Recording
never raises: telemetry must not break a lesson.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import func
from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from backend.db.models import ModelCallRecord, TurnMetricRecord
from backend.llm.schemas import TokenUsage
from backend.telemetry import context
from backend.telemetry.pricing import cost_usd

log = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class CallOutcome:
    role: str
    model: str
    latency_ms: float
    ok: bool = True
    error: Optional[str] = None
    attempts: int = 1
    first_token_ms: Optional[float] = None
    tokens: Optional[TokenUsage] = None
    search_queries: int = 0
    estimated: bool = False
    purpose: Optional[str] = None  # overrides the purpose tag of the enclosing scope


@dataclass
class TurnTimings:
    session_id: str
    project_id: str
    turn_id: str
    stt_ms: Optional[float] = None
    first_sentence_ms: Optional[float] = None
    first_audio_ms: Optional[float] = None
    total_ms: Optional[float] = None
    model_calls: int = 0
    interrupted: bool = False


@dataclass
class SessionTotals:
    calls: int = 0
    failed_calls: int = 0
    cost_usd: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    search_queries: int = 0
    unpriced_calls: int = 0  # calls to a model missing from the price table
    by_role: dict[str, float] = field(default_factory=dict)  # role -> cost


class UsageRecorder:
    def __init__(self, engine: Engine, user_id: str = "local", *, free_tier: bool = False) -> None:
        self.engine = engine
        self.user_id = user_id
        # A free-tier key costs nothing, so calls are stored at 0 (real token counts are kept).
        self.free_tier = free_tier

    def record_call(self, outcome: CallOutcome) -> Optional[ModelCallRecord]:
        try:
            tags = context.current()
            now = _now()
            tokens = outcome.tokens or TokenUsage()
            row = ModelCallRecord(
                user_id=self.user_id,
                created_at=now.isoformat(),
                session_id=tags.get("session_id"),
                project_id=tags.get("project_id"),
                turn_id=tags.get("turn_id"),
                purpose=outcome.purpose or tags.get("purpose"),
                role=outcome.role,
                model=outcome.model,
                ok=outcome.ok,
                error=(outcome.error or None) and outcome.error[:2000],
                attempts=outcome.attempts,
                latency_ms=round(outcome.latency_ms, 1),
                first_token_ms=None if outcome.first_token_ms is None else round(outcome.first_token_ms, 1),
                input_tokens=tokens.input_tokens,
                output_tokens=tokens.output_tokens,
                thinking_tokens=tokens.thinking_tokens,
                cached_tokens=tokens.cached_tokens,
                search_queries=outcome.search_queries,
                estimated=outcome.estimated,
                cost_usd=0.0 if self.free_tier else (
                    cost_usd(outcome.model, outcome.tokens, now.date()) if outcome.tokens else None
                ),
            )
            with Session(self.engine) as db:
                db.add(row)
                db.commit()
                db.refresh(row)
            return row
        except Exception:  # pragma: no cover - telemetry must never break a call
            log.exception("could not record model call")
            return None

    def record_turn(self, timings: TurnTimings) -> None:
        try:
            row = TurnMetricRecord(
                user_id=self.user_id, created_at=_now().isoformat(), **{k: v for k, v in vars(timings).items()}
            )
            with Session(self.engine) as db:
                db.add(row)
                db.commit()
        except Exception:  # pragma: no cover
            log.exception("could not record turn timings")

    # read side

    def session_totals(self, session_id: str) -> SessionTotals:
        with Session(self.engine) as db:
            rows = db.exec(
                select(ModelCallRecord).where(
                    ModelCallRecord.user_id == self.user_id, ModelCallRecord.session_id == session_id
                )
            ).all()
        return _totals(rows)

    def project_usage(self, project_id: str) -> dict:
        """Per-session totals and average turn latency for one project, newest first."""
        with Session(self.engine) as db:
            calls = db.exec(
                select(ModelCallRecord)
                .where(ModelCallRecord.user_id == self.user_id, ModelCallRecord.project_id == project_id)
                .order_by(ModelCallRecord.id)
            ).all()
            turns = db.exec(
                select(TurnMetricRecord).where(
                    TurnMetricRecord.user_id == self.user_id, TurnMetricRecord.project_id == project_id
                )
            ).all()
            first_seen = dict(
                db.exec(
                    select(ModelCallRecord.session_id, func.min(ModelCallRecord.created_at))
                    .where(ModelCallRecord.user_id == self.user_id, ModelCallRecord.project_id == project_id)
                    .group_by(ModelCallRecord.session_id)
                ).all()
            )
        sessions: dict[str, list[ModelCallRecord]] = {}
        for row in calls:
            sessions.setdefault(row.session_id or "(no session)", []).append(row)
        out = []
        for session_id, rows in sessions.items():
            totals = _totals(rows)
            session_turns = [t for t in turns if t.session_id == session_id]
            out.append(
                {
                    "session_id": session_id,
                    "started_at": first_seen.get(session_id),
                    "turns": len(session_turns),
                    "avg_first_audio_ms": _avg([t.first_audio_ms for t in session_turns]),
                    "avg_stt_ms": _avg([t.stt_ms for t in session_turns]),
                    **vars(totals),
                }
            )
        out.sort(key=lambda s: s["started_at"] or "", reverse=True)
        return {"project_id": project_id, "sessions": out, **vars(_totals(calls))}


def _avg(values: list[Optional[float]]) -> Optional[float]:
    present = [v for v in values if v is not None]
    return round(sum(present) / len(present), 1) if present else None


def _totals(rows) -> SessionTotals:
    t = SessionTotals()
    for r in rows:
        t.calls += 1
        t.failed_calls += 0 if r.ok else 1
        t.input_tokens += r.input_tokens
        t.output_tokens += r.output_tokens
        t.thinking_tokens += r.thinking_tokens
        t.search_queries += r.search_queries
        if r.cost_usd is None:
            t.unpriced_calls += 1 if r.ok else 0
        else:
            t.cost_usd += r.cost_usd
            t.by_role[r.role] = t.by_role.get(r.role, 0.0) + r.cost_usd
    t.cost_usd = round(t.cost_usd, 6)
    t.by_role = {k: round(v, 6) for k, v in t.by_role.items()}
    return t
