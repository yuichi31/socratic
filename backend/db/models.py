"""Database tables. Every table carries ``user_id`` (default "local").

Only Postgres-compatible column types are used: String, Integer, Text, JSON.
Nested structures (syllabus, misconceptions, ...) are stored as JSON and
validated through the Pydantic models in ``backend.state.models``.
"""

from __future__ import annotations

from typing import Any, Optional

from sqlalchemy import JSON, Column, Text
from sqlmodel import Field, SQLModel


class ProjectRecord(SQLModel, table=True):
    __tablename__ = "projects"

    user_id: str = Field(default="local", primary_key=True)
    project_id: str = Field(primary_key=True)
    title: str = ""
    deck_asset_key: Optional[str] = None
    total_slides: int = 0
    last_slide_index: int = 0
    target_depth: Optional[str] = None
    syllabus: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    misconceptions: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    notes_markdown: str = Field(default="", sa_column=Column(Text, nullable=False))
    citations: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    assignments: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    rolling_summary: str = Field(default="", sa_column=Column(Text, nullable=False))
    baseline: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))


class SlideRecord(SQLModel, table=True):
    __tablename__ = "slides"

    user_id: str = Field(default="local", primary_key=True)
    project_id: str = Field(primary_key=True)
    slide_index: int = Field(primary_key=True)
    text_content: str = Field(default="", sa_column=Column(Text, nullable=False))
    image_asset_key: str
