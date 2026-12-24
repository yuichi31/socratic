"""Reading the map and finding connections for topics that have none yet."""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from backend.knowledge.graph import KnowledgeMap, build_map
from backend.knowledge.linker import find_links

if TYPE_CHECKING:  # the services container holds the store, which this package defines
    from backend.services import Services

log = logging.getLogger(__name__)

MAX_TOPICS_AT_ONCE = 4


def read_map(svc: "Services", user_id: str) -> KnowledgeMap:
    return build_map(svc.state.list_projects(user_id), svc.knowledge.links(user_id))


async def link_pending(svc: "Services", user_id: str, limit: int = MAX_TOPICS_AT_ONCE) -> None:
    """Look for connections of topics that were added or changed since the last look. A failure waits for next time."""
    projects = svc.state.list_projects(user_id)
    for project in svc.knowledge.pending(user_id, projects)[:limit]:
        try:
            links = await find_links(svc.router, project, [p for p in projects if p.project_id != project.project_id])
        except Exception as exc:
            log.warning("no connections looked for in %s: %s", project.project_id, exc)
            return
        svc.knowledge.save(user_id, project, links)
