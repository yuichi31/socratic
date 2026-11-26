from __future__ import annotations

from pathlib import Path

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.pool import StaticPool
from sqlmodel import SQLModel, create_engine

from backend.db import models  # noqa: F401  (registers tables on SQLModel.metadata)


def make_engine(database_url: str, echo: bool = False) -> Engine:
    """Create an engine. In-memory SQLite shares one connection across threads."""
    kwargs: dict = {"echo": echo}
    if database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        if database_url in ("sqlite://", "sqlite:///:memory:"):
            kwargs["poolclass"] = StaticPool
        else:
            db_path = database_url.split("sqlite:///", 1)[-1]
            if db_path:
                Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    return create_engine(database_url, **kwargs)


class MigrationError(RuntimeError):
    pass


def init_db(engine: Engine) -> None:
    """Create missing tables, then add any columns the models gained since.

    This is a deliberately tiny, additive-only migration step: it never drops,
    renames or retypes anything. New columns must be nullable or carry a
    ``server_default``. Switch to Alembic before there is data you can't
    rebuild (renames, type changes, multiple users).
    """
    SQLModel.metadata.create_all(engine)
    add_missing_columns(engine)


def add_missing_columns(engine: Engine) -> list[str]:
    added: list[str] = []
    inspector = inspect(engine)
    for table in SQLModel.metadata.sorted_tables:
        existing = {c["name"] for c in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name in existing:
                continue
            default = column.server_default.arg if column.server_default is not None else None
            if not column.nullable and default is None:
                raise MigrationError(
                    f"{table.name}.{column.name} is NOT NULL without a server_default; "
                    "give it one or write a real migration"
                )
            ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {column.type.compile(engine.dialect)}'
            if default is not None:
                ddl += f" NOT NULL DEFAULT '{default}'" if not column.nullable else f" DEFAULT '{default}'"
            with engine.begin() as conn:
                conn.execute(text(ddl))
            added.append(f"{table.name}.{column.name}")
    return added
