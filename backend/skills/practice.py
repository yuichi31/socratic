"""Which skills a practice round asks about: what is fading first, then what was never really shown, then the rest."""

from __future__ import annotations

from backend.skills.planner import PRACTICE_ITEMS
from backend.skills.standing import SkillView, TreeView

FEWEST = 3  # questions that make a round


def worth(v: SkillView) -> tuple:
    """Sorts what to ask about first."""
    unproven = v.because in ("placement", "said", "above")
    return not v.fading, v.tier != "shaky", not unproven, v.tier == "solid", v.seen_at or ""


def pick(view: TreeView, at_most: int = PRACTICE_ITEMS) -> list[str]:
    """Ids of the skills to ask about, one per question; with few skills, some come twice."""
    met = sorted((v for v in view.skills if v.tier != "new"), key=worth)[:at_most]
    return [met[n % len(met)].id for n in range(max(len(met), FEWEST))] if met else []
