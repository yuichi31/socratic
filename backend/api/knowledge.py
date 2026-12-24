"""REST routes for the knowledge map: read it, and look for connections of topics that have none yet."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from backend.api.projects import USER_ID, llm_problem, services
from backend.knowledge.graph import KnowledgeMap
from backend.knowledge.service import link_pending, read_map
from backend.services import Services

router = APIRouter(prefix="/api")


class KnowledgeResponse(BaseModel):
    map: KnowledgeMap
    pending: int  # topics whose connections have not been looked for; 0 when there is no model to look


def _respond(svc: Services) -> KnowledgeResponse:
    waiting = svc.knowledge.pending(USER_ID, svc.state.list_projects(USER_ID)) if llm_problem(svc) is None else []
    return KnowledgeResponse(map=read_map(svc, USER_ID), pending=len(waiting))


@router.get("/knowledge", response_model=KnowledgeResponse)
def get_knowledge(request: Request):
    return _respond(services(request))


@router.post("/knowledge/refresh", response_model=KnowledgeResponse)
async def refresh_knowledge(request: Request):
    svc = services(request)
    if llm_problem(svc) is None:
        await link_pending(svc, USER_ID)
    return _respond(svc)
