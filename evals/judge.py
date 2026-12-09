"""Live-mode grading: render a session as a transcript, ask the deep_grader role for a verdict."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Optional

from backend.llm.schemas import CanonicalMessage, ImagePart, TextPart, ToolCallPart, ToolResultPart
from backend.state.models import SessionState

from evals.checks import Check

if TYPE_CHECKING:
    from evals.harness import EvalContext


def transcript(session: SessionState) -> str:
    lines = []
    for m in session.recent_turns:
        for p in m.parts:
            if isinstance(p, TextPart) and p.text:
                who = {"user": "STUDENT", "assistant": "TUTOR"}.get(m.role, m.role.upper())
                lines.append(f"{who}: {p.text}")
            elif isinstance(p, ImagePart):
                lines.append(f"[{'image' if p.data else 'image removed'}: {p.label or p.placeholder}]")
            elif isinstance(p, ToolCallPart):
                lines.append(f"[tutor called {p.name}({json.dumps(p.arguments)})]")
            elif isinstance(p, ToolResultPart):
                lines.append(f"[tool {p.name} returned {json.dumps(p.result)}]")
    return "\n".join(lines)


JUDGE_SCHEMA = {
    "type": "object",
    "properties": {"pass": {"type": "boolean"}, "reason": {"type": "string"}},
    "required": ["pass", "reason"],
}


def judge(ctx: EvalContext, rubric: str, material: str, images: Optional[list[bytes]] = None) -> Check:
    prompt = (
        "You are grading one AI tutor reply against a rubric. Be strict: pass only if every "
        "requirement in the rubric is met.\n\n"
        f"RUBRIC:\n{rubric}\n\nCONVERSATION (the reply to grade is the last TUTOR line):\n{material}\n\n"
        'Answer as JSON: {"pass": true|false, "reason": "<one sentence>"}'
    )
    parts: list = [TextPart(text=prompt)]
    parts += [ImagePart(data=img, label="image the student showed") for img in images or []]
    response = ctx.run(
        ctx.router.generate(
            "deep_grader", [CanonicalMessage(role="user", parts=parts)], response_schema=JUDGE_SCHEMA,
            purpose="eval.judge",
        )
    )
    try:
        verdict = json.loads(response.text)
        return Check("judge: rubric", bool(verdict["pass"]), str(verdict.get("reason", "")))
    except (ValueError, KeyError, TypeError) as exc:
        return Check("judge: rubric", False, f"unparseable judge output ({exc}): {response.text[:200]}")
