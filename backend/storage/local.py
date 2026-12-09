from __future__ import annotations

import uuid
from pathlib import Path, PurePosixPath

from backend.storage.base import StorageBackend, StorageError


class LocalDiskStorage(StorageBackend):
    """Stores objects as files under a root directory."""

    def __init__(self, root: str | Path) -> None:
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        if not key or "\\" in key or "\x00" in key:
            raise StorageError(f"invalid storage key: {key!r}")
        rel = PurePosixPath(key)
        if rel.is_absolute() or ".." in rel.parts or rel.parts[0].endswith(":"):
            raise StorageError(f"storage key escapes root: {key!r}")
        path = (self.root / Path(*rel.parts)).resolve()
        try:
            path.relative_to(self.root)
        except ValueError as exc:  # e.g. via a symlink inside root
            raise StorageError(f"storage key escapes root: {key!r}") from exc
        return path

    def save_bytes(self, key: str, data: bytes) -> str:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{path.name}.{uuid.uuid4().hex[:8]}.tmp")
        try:
            tmp.write_bytes(data)
            tmp.replace(path)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
        return key

    def load_bytes(self, key: str) -> bytes:
        path = self._path(key)
        if not path.is_file():
            raise StorageError(f"no object at key: {key!r}")
        return path.read_bytes()

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)
