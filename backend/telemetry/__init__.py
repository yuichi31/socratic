"""Cost and latency telemetry: what every model call cost and how long it took.

  context.py   tag(session_id=..., purpose=...) scopes calls to a session/feature
  pricing.py   dated price table -> USD per call
  recorder.py  writes model_calls / turn_metrics rows; aggregates for the UI
"""

from backend.telemetry.context import tag
from backend.telemetry.recorder import CallOutcome, SessionTotals, TurnTimings, UsageRecorder

__all__ = ["CallOutcome", "SessionTotals", "TurnTimings", "UsageRecorder", "tag"]
