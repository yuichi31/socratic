"""Storage interface for every asset (PDFs, slide PNGs, canvas PNGs).

Keys are forward-slash relative paths such as
``local/projects/proj_1/slides/0003.png``. Business logic only ever sees keys,
so swapping LocalDiskStorage for S3/R2 later is a configuration change.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class StorageError(Exception):
    """Raised for invalid keys or missing objects."""


class StorageBackend(ABC):
    @abstractmethod
    def save_bytes(self, key: str, data: bytes) -> str:
        """Store ``data`` under ``key`` (overwriting) and return the key."""

    @abstractmethod
    def load_bytes(self, key: str) -> bytes:
        """Return the bytes stored under ``key``; raise StorageError if missing."""

    @abstractmethod
    def exists(self, key: str) -> bool: ...

    @abstractmethod
    def delete(self, key: str) -> None:
        """Delete ``key``. Deleting a missing key is a no-op."""
