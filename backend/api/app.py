"""FastAPI application factory.

  /api/...       REST (projects.py, authoring.py, curriculum.py, intake.py, review.py, knowledge.py,
                 skills.py, folders.py) and the session WebSocket (ws.py)
  /              the built frontend (frontend/dist), when it exists

In development, run Vite separately (``npm run dev`` in frontend/); it proxies
/api to this server.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from backend.api import authoring, curriculum, extras, folders, intake, knowledge, projects, review, skills, ws
from backend.config import Settings, get_settings
from backend.services import Services

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


@asynccontextmanager
async def _lifespan(app: FastAPI):
    try:
        yield
    finally:
        await app.state.services.generations.cancel_all()
        await app.state.services.router.aclose()


def create_app(services: Optional[Services] = None, settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(title="Socratic tutor", version="0.1.0", lifespan=_lifespan)
    app.state.services = services or Services.from_settings(settings or get_settings())
    app.include_router(projects.router)
    app.include_router(intake.router)
    app.include_router(authoring.router)
    app.include_router(extras.router)
    app.include_router(curriculum.router)
    app.include_router(review.router)
    app.include_router(knowledge.router)
    app.include_router(skills.router)
    app.include_router(folders.router)
    app.include_router(ws.router)
    if FRONTEND_DIST.is_dir():
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
    return app
