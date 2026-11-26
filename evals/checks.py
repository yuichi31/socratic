"""A named pass/fail assertion. Fixtures return lists of these."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class Check:
    name: str
    passed: bool
    detail: str = ""


def check(name: str, condition: Any, detail: str = "") -> Check:
    return Check(name, bool(condition), detail)
