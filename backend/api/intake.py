"""REST route for the conversation before a lecture is built (``backend/curriculum/intake.py``)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.api.projects import services
from backend.curriculum.intake import MAX_QUESTIONS, IntakeStep, IntakeTurn, next_step
from backend.llm.providers.base import ProviderError
from backend.llm.structured import StructuredOutputError

router = APIRouter(prefix="/api")


class IntakeIn(BaseModel):
    prompt: str = Field(default="", max_length=4000)
    notes: str = Field(default="", max_length=60_000)
    turns: list[IntakeTurn] = Field(default_factory=list, max_length=MAX_QUESTIONS)


@router.post("/intake", response_model=IntakeStep)
async def intake(body: IntakeIn, request: Request):
    if not body.prompt.strip() and not body.notes.strip():
        raise HTTPException(422, "Give a topic, or paste notes, first.")
    try:
        return await next_step(services(request).router, body.prompt, body.notes, body.turns)
    except StructuredOutputError as exc:
        raise HTTPException(502, f"the model returned unusable output: {exc}")
    except ProviderError as exc:
        raise HTTPException(503, str(exc))
