"""Mutation check: prove the mock evals still catch real bugs.

  uv run python evals/mutants.py

Each mutant plants one realistic bug in the source (an exact text
replacement), runs the mock evals, and restores the file, even on error or
Ctrl-C. Every mutant must make at least one fixture fail. Run this after
editing fixtures or the code they guard. A MISSED line means an eval has gone
blind to that bug.

If a mutant reports "anchor not found", the code it targets was refactored:
update ``old`` to the new code that implements the same behaviour.
"""

from __future__ import annotations

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Mutant:
    name: str
    path: str
    old: str
    new: str


MUTANTS = [
    Mutant(
        "assessment not forced in step 1",
        "backend/agents/teacher.py",
        'tool_definitions(), ForcedTool(name=ASSESS))',
        'tool_definitions(), "auto")',
    ),
    Mutant(
        "breaker changes the reply a turn late",
        "backend/agents/teacher.py",
        "            turn.result.directive = transition.directive\n",
        "",
    ),
    Mutant(
        "assessment tool left in the reply phase",
        "backend/agents/teacher.py",
        "tool_definitions(exclude=frozenset({ASSESS}))",
        "tool_definitions()",
    ),
    Mutant("breaker threshold 3", "backend/agents/policy.py", "BREAKER_THRESHOLD = 2", "BREAKER_THRESHOLD = 3"),
    Mutant(
        "whiteboard not re-attached in WHITEBOARD_CRITIQUE",
        "backend/agents/context.py",
        "return changed or session.mode == TutorMode.WHITEBOARD_CRITIQUE",
        "return changed",
    ),
    Mutant(
        "[user interrupted] marker dropped",
        "backend/state/manager.py",
        '_replace_text(message, f"{heard} {INTERRUPTED_MARKER}" if heard else INTERRUPTED_MARKER)',
        "_replace_text(message, heard)",
    ),
    Mutant(
        "graded mistakes not injected in ASSIGNMENT_DEBRIEF",
        "backend/agents/context.py",
        "if s.mode == TutorMode.ASSIGNMENT_DEBRIEF and s.debrief_assignment_id:",
        "if False:",
    ),
    Mutant(
        "async tool runs inline instead of dispatching",
        "backend/agents/tools.py",
        'return {"status": "dispatched", "job_id": job.job_id}',
        'return {"status": "done"}',
    ),
    Mutant(
        "grader verdict ignores the partial threshold",
        "backend/curriculum/grading.py",
        'return "partial" if score >= PARTIAL_AT else "incorrect"',
        'return "incorrect"',
    ),
]


def run_mock_evals() -> list[str]:
    # -B / PYTHONDONTWRITEBYTECODE: never cache a mutated module as .pyc. A mutant
    # and the original can have the same size, and if the restore lands in the same
    # second, Python's mtime+size check would keep running the mutant afterwards.
    proc = subprocess.run(
        [sys.executable, "-B", str(ROOT / "evals" / "run_evals.py"), "--mode", "mock"],
        capture_output=True,
        text=True,
        cwd=ROOT,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
    )
    return [line.split("  ")[0] for line in proc.stdout.splitlines() if " FAIL " in line]


def main() -> int:
    if run_mock_evals():
        print("Mock evals fail on unmodified code; fix that first.")
        return 2
    missed = 0
    for m in MUTANTS:
        path = ROOT / m.path
        original = path.read_text(encoding="utf-8")
        if original.count(m.old) != 1:
            print(f"ERROR   {m.name}: anchor not found in {m.path}")
            missed += 1
            continue
        try:
            path.write_text(original.replace(m.old, m.new), encoding="utf-8")
            failing = run_mock_evals()
        finally:
            path.write_text(original, encoding="utf-8")
        missed += not failing
        print(f"{'CAUGHT' if failing else 'MISSED'}  {m.name:48} {', '.join(failing) or 'no fixture failed'}")
    print(f"\n{len(MUTANTS) - missed}/{len(MUTANTS)} mutants caught")
    return 1 if missed else 0


if __name__ == "__main__":
    sys.exit(main())
