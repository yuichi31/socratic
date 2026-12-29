"""Turns a figure from Poly Haven (all CC0) into what the browser loads: frontend/src/world/figures/<name>.bin and .webp.

Run it only to add or change one:
  uv run --with numpy --with scipy --with pillow --with meshoptimizer python scripts/prepare_figures.py <name> <folder with m.gltf, m.bin and nor.jpg (the OpenGL normal map)>
The .bin: a header of four uint32 (vertices, indices, radius map columns, rows), then positions (int16 x3 + occlusion and
thickness as uint8), normals (int8 x3 + padding), uvs (uint16 x2), indices (uint16), and how far the figure reaches from
its axis in every direction and height (uint8). Its height runs from -1 to 1; world/figures.ts reads it. The .webp is the
normal map. A new figure also needs a line in world/shapes.ts and a picture (scripts/draw_shapes.py).
"""

import json
import struct
import sys
from pathlib import Path

import meshoptimizer
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

GRID = 176  # voxels along the height
COLUMNS, ROWS = 128, 96  # of the radius map
RAYS = 48
MOST = 15000  # triangles; the normal map has the rest
GRAINY = {"cat"}
OUT = Path(__file__).resolve().parents[1] / "frontend/src/world/figures"


def read(folder: Path):
    doc = json.loads((folder / "m.gltf").read_text())
    raw = (folder / "m.bin").read_bytes()

    def take(i, width):
        a = doc["accessors"][i]
        view = doc["bufferViews"][a["bufferView"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        kind = {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]]
        return np.frombuffer(raw, kind, a["count"] * width, start).reshape(-1, width)

    prims = doc["meshes"][0]["primitives"]
    parts = [[take(p["attributes"][k], w).astype("f4") for k, w in (("POSITION", 3), ("NORMAL", 3), ("TEXCOORD_0", 2))] for p in prims]
    starts = np.cumsum([0] + [len(p[0]) for p in parts])
    idx = np.concatenate([take(p["indices"], 1).ravel().astype("u4") + s for p, s in zip(prims, starts)])
    return *(np.concatenate([p[k] for p in parts]) for k in range(3)), idx


def fewer(p, n, uv, idx):
    """No more triangles than are seen, and only the corners they need."""
    if len(idx) > MOST * 3:
        out = np.zeros(len(idx), "u4")
        count = meshoptimizer.simplify(out, idx, p, target_index_count=MOST * 3, target_error=0.02)
        idx = out[:count]
    used, idx = np.unique(idx, return_inverse=True)
    return p[used], n[used], uv[used], idx.ravel()


def voxels(p, tri):
    """Which cells are inside: the surface is sampled densely, then every level is filled."""
    lo, step = p.min(0) - 0.08, 2.0 / GRID
    size = np.ceil((p.max(0) + 0.08 - lo) / step).astype(int)
    hull = np.zeros(size, bool)
    a, b, c = (p[tri[:, k]] for k in range(3))
    rng = np.random.default_rng(1)
    for _ in range(160):
        u, v = rng.random((2, len(tri), 1))
        flip = u + v > 1
        u, v = np.where(flip, 1 - u, u), np.where(flip, 1 - v, v)
        hull[tuple((((a + u * (b - a) + v * (c - a)) - lo) / step).astype(int).T)] = True
    closed = ndimage.binary_closing(hull, iterations=2)
    for y in range(size[1]):  # floor by floor, because the base is open underneath
        closed[:, y] = ndimage.binary_fill_holes(closed[:, y])
    return closed, lo, step


def main():
    name, folder = sys.argv[1], Path(sys.argv[2])
    p, n, uv, idx = fewer(*read(folder))
    middle = np.array([(p[:, 0].min() + p[:, 0].max()) / 2, 0, (p[:, 2].min() + p[:, 2].max()) / 2])
    low, high = p[:, 1].min(), p[:, 1].max()
    scale = 2 / (high - low)
    p = (p - middle) * scale
    p[:, 1] -= low * scale + 1
    tri = idx.reshape(-1, 3)
    solid, lo, step = voxels(p, tri)
    far = ndimage.distance_transform_edt(~solid) * step - ndimage.distance_transform_edt(solid) * step
    sample = lambda q: ndimage.map_coordinates(far, ((q - lo) / step - 0.5).T, order=1, mode="nearest")

    # How open every point lies: rays over the half sphere above it, and how thick the stone is behind it.
    k = np.arange(RAYS) + 0.5
    up, turn = np.sqrt(1 - k / RAYS), np.pi * (1 + 5**0.5) * k
    rays = np.stack([np.cos(turn) * np.sqrt(1 - up**2), np.sin(turn) * np.sqrt(1 - up**2), up], 1)
    side = np.cross(n, np.where(np.abs(n[:, :1]) < 0.9, [[1.0, 0, 0]], [[0, 1.0, 0]]))
    side /= np.linalg.norm(side, axis=1, keepdims=True) + 1e-9
    other = np.cross(n, side)
    open_ = np.zeros(len(p))
    for x, y, z in rays:
        d = side * x + other * y + n * z
        clear = np.ones(len(p))
        for t in np.geomspace(0.03, 0.75, 14):
            clear = np.minimum(clear, np.clip(sample(p + n * 0.012 + d * t) / (0.16 * t) + 0.6, 0, 1))
        open_ += clear / RAYS
    thick = np.zeros(len(p))
    for t in np.linspace(0.03, 0.9, 30):
        thick += (sample(p - n * t) < 0) * (0.9 / 30)

    # How far it reaches from its axis.
    reach = np.zeros((ROWS, COLUMNS))
    for row in range(ROWS):
        y = -1 + 2 * (row + 0.5) / ROWS
        for r in np.linspace(0.005, 1.2, 240):
            a = np.arange(COLUMNS) / COLUMNS * 2 * np.pi
            q = np.stack([r * np.sin(a), np.full(COLUMNS, y), r * np.cos(a)], 1)
            reach[row] = np.where(sample(q) < 0, r, reach[row])
    reach = ndimage.gaussian_filter(reach, 0.8, mode=("nearest", "wrap"))

    pos = np.clip(np.round(p / 1.25 * 32767), -32767, 32767).astype("<i2")
    extra = np.stack([open_ * 255, np.clip(thick / 0.9, 0, 1) * 255], 1).round().astype("u1")
    body = b"".join(pos[i].tobytes() + extra[i].tobytes() for i in range(len(p)))
    normals = np.concatenate([np.round(n * 127).astype("i1"), np.zeros((len(n), 1), "i1")], 1).tobytes()
    uvs = np.clip(np.round(uv * 65535), 0, 65535).astype("<u2").tobytes()
    (OUT / f"{name}.bin").write_bytes(struct.pack("<4I", len(p), len(idx), COLUMNS, ROWS) + body + normals + uvs + idx.astype("<u2").tobytes() + np.clip(reach / 1.25 * 255, 0, 255).round().astype("u1").tobytes())
    relief = Image.open(folder / "nor.jpg").convert("RGB")
    if name in GRAINY:  # the grain of concrete is not that of marble, and in glass it is only noise
        relief = relief.filter(ImageFilter.GaussianBlur(3.2)).resize((512, 512), Image.LANCZOS)
    relief.save(OUT / f"{name}.webp", quality=72, method=6)
    print(name, *(f"{(OUT / (name + x)).stat().st_size // 1024} kB" for x in (".bin", ".webp")), len(p), "corners", len(idx) // 3, "faces, reaches", reach.max().round(2), "wide", p.min(0).round(2), p.max(0).round(2))


main()
