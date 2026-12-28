"""Database tables. Every table carries ``user_id`` (default "local").

Only Postgres-compatible column types are used: String, Integer, Text, JSON, Boolean, Float.
Nested structures (syllabus, misconceptions, ...) are stored as JSON and
validated through the Pydantic models in ``backend.state.models``.
"""

from __future__ import annotations

from typing import Any, Optional

from sqlalchemy import JSON, Boolean, Column, String, Text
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
    slide_notes: dict[str, list[str]] = Field(
        default_factory=dict, sa_column=Column(JSON, nullable=False, server_default="{}")
    )
    notes_mode: str = Field(
        default="auto", sa_column=Column(String, nullable=False, server_default="auto")
    )
    citations: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    diagrams: list[dict[str, Any]] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False, server_default="[]")
    )
    assignments: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    rolling_summary: str = Field(default="", sa_column=Column(Text, nullable=False))
    baseline: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    brief: Optional[dict[str, Any]] = Field(default=None, sa_column=Column(JSON, nullable=True))
    extra_slides: list[dict[str, Any]] = Field(
        default_factory=list, sa_column=Column(JSON, nullable=False, server_default="[]")
    )
    touched_at: Optional[str] = None


class SlideRecord(SQLModel, table=True):
    __tablename__ = "slides"

    user_id: str = Field(default="local", primary_key=True)
    project_id: str = Field(primary_key=True)
    slide_index: int = Field(primary_key=True)
    text_content: str = Field(default="", sa_column=Column(Text, nullable=False))
    image_asset_key: str
    # For generated decks: what the professor knows about this slide but doesn't show
    # (role, key message, talk track, check question, anchors to point at).
    teaching_notes: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))


class SlideQualityRecord(SQLModel, table=True):
    """How one generated slide's build went (``authoring/quality.py``). Replaced when the slide is redone."""

    __tablename__ = "slide_quality"

    user_id: str = Field(default="local", primary_key=True)
    project_id: str = Field(primary_key=True)
    slide_index: int = Field(primary_key=True)
    generation_id: Optional[str] = None  # the generation that built or last redid the slide
    created_at: str = ""  # ISO-8601 UTC
    data: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))


class ModelCallRecord(SQLModel, table=True):
    """One model or speech call: who made it, what it cost, how long it took."""

    __tablename__ = "model_calls"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(default="local", index=True)
    created_at: str  # ISO-8601 UTC
    session_id: Optional[str] = Field(default=None, index=True)
    project_id: Optional[str] = Field(default=None, index=True)
    turn_id: Optional[str] = None
    purpose: Optional[str] = None  # e.g. "teacher.reply", "grading.short_answer"
    role: str  # teacher_fast | qa_vision | deep_grader | scribe_fast | stt | tts
    model: str
    ok: bool = True
    error: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    attempts: int = 1
    latency_ms: float = 0
    first_token_ms: Optional[float] = None
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0
    cached_tokens: int = 0
    search_queries: int = 0
    estimated: bool = False  # token counts estimated (e.g. TTS audio length), not reported
    cost_usd: Optional[float] = None


class TurnMetricRecord(SQLModel, table=True):
    """Where the time went in one voice turn, from the student's side."""

    __tablename__ = "turn_metrics"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: str = Field(default="local", index=True)
    created_at: str
    session_id: str = Field(index=True)
    project_id: str
    turn_id: str
    stt_ms: Optional[float] = None  # utterance received -> transcript
    first_sentence_ms: Optional[float] = None  # transcript -> first tutor sentence
    first_audio_ms: Optional[float] = None  # transcript -> first audio chunk sent
    total_ms: Optional[float] = None  # utterance received -> turn finished
    model_calls: int = 0
    interrupted: bool = False


class ReviewCardRecord(SQLModel, table=True):
    """A spaced-repetition card built from a slide check question or a missed graded item.

    ``source_ref`` is the dedupe key within a project (``slide:5`` or ``<assignment_id>:<item_id>``), so
    rebuilding cards from the same source never duplicates them. Scheduling fields follow
    ``backend.curriculum.spaced``; timestamps are ISO-8601 UTC strings.
    """

    __tablename__ = "review_cards"

    user_id: str = Field(default="local", primary_key=True)
    card_id: str = Field(primary_key=True)
    project_id: str = Field(index=True)
    chapter_id: Optional[str] = None
    concept: str = ""
    front: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    back: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    source: str = "slide_check"  # slide_check | recap_miss | checkpoint_miss | exam_miss
    source_ref: str = ""
    created_at: str = ""
    due_at: str = ""
    interval_days: float = 0
    ease: float = 2.5
    reps: int = 0
    lapses: int = 0
    last_reviewed_at: Optional[str] = None
    suspended: bool = Field(default=False, sa_column=Column(Boolean, nullable=False, server_default="0"))


class ConceptLinkRecord(SQLModel, table=True):
    """A connection between concepts of two topics that the linker found (``backend/knowledge``)."""

    __tablename__ = "concept_links"

    user_id: str = Field(default="local", primary_key=True)
    a_project: str = Field(primary_key=True)
    a_name: str = Field(primary_key=True)
    b_project: str = Field(primary_key=True)
    b_name: str = Field(primary_key=True)
    kind: str  # same | builds_on | like
    why: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))


class LinkedTopicRecord(SQLModel, table=True):
    """A topic the linker has looked at, and the concepts it had then."""

    __tablename__ = "linked_topics"

    user_id: str = Field(default="local", primary_key=True)
    project_id: str = Field(primary_key=True)
    fingerprint: str


class SkillTreeRecord(SQLModel, table=True):
    """A goal and the skills that lead to it (``backend/skills``). ``data`` is a ``SkillTree``."""

    __tablename__ = "skill_trees"

    user_id: str = Field(default="local", primary_key=True)
    tree_id: str = Field(primary_key=True)
    created_at: str = ""  # ISO-8601 UTC
    data: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))


class FolderRecord(SQLModel, table=True):
    """A folder for topics and skill trees (``backend/library``)."""

    __tablename__ = "folders"

    user_id: str = Field(default="local", primary_key=True)
    folder_id: str = Field(primary_key=True)
    name: str = ""
    color: int = 0
    created_at: str = ""  # ISO-8601 UTC


class FolderItemRecord(SQLModel, table=True):
    """Which folder a topic (``project_id``) or a tree (``tree_id``) is in."""

    __tablename__ = "folder_items"

    user_id: str = Field(default="local", primary_key=True)
    item_id: str = Field(primary_key=True)
    folder_id: str = Field(index=True)
    added_at: str = ""  # ISO-8601 UTC
