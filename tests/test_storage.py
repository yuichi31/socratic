import pytest

from backend.storage import LocalDiskStorage, StorageError


def test_round_trip_exists_delete(storage):
    key = "local/projects/p1/slides/0000.png"
    assert not storage.exists(key)
    assert storage.save_bytes(key, b"\x89PNGdata") == key
    assert storage.exists(key)
    assert storage.load_bytes(key) == b"\x89PNGdata"
    storage.save_bytes(key, b"new")
    assert storage.load_bytes(key) == b"new"
    storage.delete(key)
    assert not storage.exists(key)
    storage.delete(key)  # missing key is a no-op


def test_missing_key_raises(storage):
    with pytest.raises(StorageError):
        storage.load_bytes("nope/missing.png")


@pytest.mark.parametrize(
    "key",
    ["../escape.txt", "a/../../escape.txt", "/etc/passwd", "a\\..\\b", "", "C:/windows/x"],
)
def test_rejects_path_traversal(storage, key):
    with pytest.raises(StorageError):
        storage.save_bytes(key, b"x")


def test_files_stay_under_root(tmp_path):
    storage = LocalDiskStorage(tmp_path / "root")
    storage.save_bytes("a/b/c.bin", b"1")
    assert (tmp_path / "root" / "a" / "b" / "c.bin").read_bytes() == b"1"
    assert not (tmp_path / "c.bin").exists()
