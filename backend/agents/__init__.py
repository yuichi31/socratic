"""Teacher agent package.

  teacher.py     TeacherAgent: runs one turn (assessment phase, reply phase)
  policy.py      anti-loop circuit breaker and mode switching (pure rules)
  context.py     system prompt, current-turn message, whiteboard rule
  directives.py  per-mode directive texts
  tools.py       tool schemas; sync state tools vs async (dispatched) tools
"""

from backend.agents.context import whiteboard_hash
from backend.agents.policy import Transition, apply_assessment, asks_question, next_mode_after_reply
from backend.agents.teacher import TeacherAgent, TeacherTurnResult, run_teacher_turn

__all__ = [
    "TeacherAgent",
    "TeacherTurnResult",
    "Transition",
    "apply_assessment",
    "asks_question",
    "next_mode_after_reply",
    "run_teacher_turn",
    "whiteboard_hash",
]
