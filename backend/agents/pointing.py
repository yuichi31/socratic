"""Marks that land exactly on what they are about.

The professor's notes for a generated slide list its parts with their places ("Fair price today [51,640,949,720]",
measured when the slide was drawn). The tutor names a part and this module supplies the place, because a model
reading coordinates off a picture is usually a little off. A mark given by coordinates alone snaps to a part it
nearly covers. Slides without a list (a student's own PDF) keep the model's coordinates.
"""

from __future__ import annotations

import re
from typing import Any, Mapping, Optional

Box = tuple[float, float, float, float]  # corners, 0..1000 of the slide

_LIST = re.compile(r"\(annotate_slide [^)]*\): (.*)")  # the line written by backend/authoring/pipeline.py
_PART = re.compile(r"(?:^|; )(.+?) \[(\d+),(\d+),(\d+),(\d+)\]")
SNAP_OVERLAP = 0.3  # of the union of the two boxes
PAD_X, PAD_Y = 8, 11
LARGE = 160_000  # of the slide's million: a figure rather than a part of one


def parts_in(notes: Optional[str]) -> dict[str, Box]:
    listed = _LIST.search(notes or "")
    return {m[1].strip(): tuple(float(n) for n in m.groups()[1:]) for m in _PART.finditer(listed[1])} if listed else {}  # type: ignore[misc]


def without_places(notes: str) -> str:
    """The notes as the tutor reads them: it names parts, so it doesn't need their coordinates."""
    return re.sub(r" \[\d+,\d+,\d+,\d+\]", "", notes)


def aim(mark: Mapping[str, Any], notes: Optional[str]) -> dict[str, Any]:
    """The arguments of an ``annotate_slide`` call, moved onto the part they mean if there is one."""
    out = dict(mark)
    parts = parts_in(notes)
    box = _named(str(out.pop("target", "") or ""), parts) or _named(str(out.get("label") or ""), parts, exact=True) or _nearest(out, parts)
    if box is None:
        return out
    if (box[2] - box[0]) * (box[3] - box[1]) > LARGE and out.get("kind") in ("circle", "box", "highlight"):
        out["kind"] = "arrow"  # round a whole curve, a frame hides more than it shows
        x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        return out | {"x": min(1000.0, x + 90), "y": max(0.0, y - 130), "x2": x + 8, "y2": y - 14}
    return out | _shape(str(out.get("kind")), box)


def _named(name: str, parts: Mapping[str, Box], exact: bool = False) -> Optional[Box]:
    wanted = _words(name)
    if not wanted:
        return None
    best, most = None, 0.0
    for part, box in parts.items():
        words = _words(part)
        if words == wanted:
            return box
        share = len(words & wanted) / len(words | wanted) if words else 0.0
        if share > most:
            best, most = box, share
    return best if most >= (0.99 if exact else 0.34) else None


def _words(text: str) -> set[str]:
    return set(re.findall(r"[\w%$.]+", text.casefold())) - {"the", "a", "of", "row"}


def _nearest(mark: Mapping[str, Any], parts: Mapping[str, Box]) -> Optional[Box]:
    x, y, x2, y2 = (mark.get(k) for k in ("x", "y", "x2", "y2"))
    if None in (x, y, x2, y2) or mark.get("kind") not in ("box", "highlight", "circle"):
        return None
    corners = (x, y, x2, y2) if x2 > x and y2 > y else (x - x2 / 2, y - y2 / 2, x + x2 / 2, y + y2 / 2)
    best = max(parts.values(), key=lambda b: _overlap(corners, b), default=None)
    return best if best and _overlap(corners, best) >= SNAP_OVERLAP else None


def _overlap(a: Box, b: Box) -> float:
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    area = lambda r: (r[2] - r[0]) * (r[3] - r[1])  # noqa: E731
    return w * h / (area(a) + area(b) - w * h)


def _shape(kind: str, box: Box) -> dict[str, float]:
    """Coordinates the way each mark takes them (see ``computeProfShape`` in the frontend)."""
    left, top, right, bottom = max(0.0, box[0] - PAD_X), max(0.0, box[1] - PAD_Y), min(1000.0, box[2] + PAD_X), min(1000.0, box[3] + PAD_Y)
    x, y = (left + right) / 2, (top + bottom) / 2
    if kind == "circle":  # an ellipse through the corners would cut them off
        return {"x": x, "y": y, "x2": min(1000.0, (right - left) * 1.16), "y2": min(1000.0, (bottom - top) * 1.3)}
    if kind == "arrow":  # comes in from the side with more room and stops at the edge
        end, start = (left, left - 90) if left > 1000 - right else (right, right + 90)
        return {"x": min(1000.0, max(0.0, start)), "y": max(0.0, y - 70), "x2": end, "y2": y}
    if kind in ("box", "highlight"):
        return {"x": left, "y": top, "x2": right, "y2": bottom}
    return {"x": x, "y": y}
