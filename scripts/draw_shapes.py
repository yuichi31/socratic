"""Draws the little pictures the student picks a sculpture from: frontend/src/world/shapes.webp, one tile each, in the
order of SHAPES in world/shapes.ts. Run it after adding a shape:

  uv run --with numpy --with pillow python scripts/draw_shapes.py
"""

import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

FRONT = Path(__file__).resolve().parents[1] / "frontend"
WORLD = FRONT / "src/world"
TILE, FINER, COLUMNS = 160, 4, 8  # pixels of a tile, drawn so many times larger; tiles in a row (settings.css counts them too)
TURNED = {"band": 2.7, "cube": 1.0, "tetrahedron": 1.05}  # these show little from where the others are seen
KEY = np.array([-0.52, 0.62, 0.59])
DUMP = """
import { writeFileSync } from "node:fs";
import { FIGURES, FORMS, SOLIDS, SHAPES } from "%s/shapes.ts";
import { work } from "%s/works.ts";
const plain = Object.fromEntries([...FORMS, ...SOLIDS].map(({ id }) => { const { mesh } = work({ what: "topic", shape: id, title: "x" }); return [id, { at: [...mesh.at], normal: [...mesh.normal], open: [...mesh.open], faces: [...mesh.faces] }]; }));
writeFileSync(process.argv[2], JSON.stringify({ order: SHAPES.map((s) => s.id), yaw: Object.fromEntries(FIGURES.map((f) => [f.id, f.yaw])), plain }));
"""


def shapes() -> dict:
    with tempfile.TemporaryDirectory() as d:
        entry, bundle, out = Path(d, "in.ts"), Path(d, "out.mjs"), Path(d, "shapes.json")
        entry.write_text(DUMP % (WORLD, WORLD))
        subprocess.run([FRONT / "node_modules/.bin/rolldown", entry, "-o", bundle, "--format", "esm", "--platform", "node"], check=True, capture_output=True, cwd=FRONT)
        subprocess.run(["node", bundle, out], check=True)
        return json.loads(out.read_text())


def figure(name: str):
    raw = (WORLD / f"figures/{name}.bin").read_bytes()
    n, faces = np.frombuffer(raw, "<u4", 2)
    place = np.frombuffer(raw, "<i2", n * 4, 16).reshape(-1, 4)[:, :3] / 32767 * 1.25
    more = np.frombuffer(raw, "u1", n * 8, 16).reshape(-1, 8)
    way = np.frombuffer(raw, "i1", n * 4, 16 + n * 8).reshape(-1, 4)[:, :3] / 127
    return place, way, more[:, 6] / 255, np.frombuffer(raw, "<u2", faces, 16 + n * 16).reshape(-1, 3).astype(int)


def draw(at, way, open_, faces, yaw: float) -> Image.Image:
    c, s, lean = np.cos(yaw), np.sin(yaw), 0.12
    turn = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    turn = np.array([[1, 0, 0], [0, np.cos(lean), -np.sin(lean)], [0, np.sin(lean), np.cos(lean)]]) @ turn
    p, n, size = at @ turn.T, way @ turn.T, TILE * FINER
    low, high = p.min(0), p.max(0)
    scale = 0.9 * size / max(high[0] - low[0], high[1] - low[1])
    x, y = (p[:, 0] - (low[0] + high[0]) / 2) * scale + size / 2, size * 0.95 - (p[:, 1] - low[1]) * scale
    corner = np.stack([x, y, p[:, 2] * scale], 1)[faces]
    steps = np.ceil(np.linalg.norm(corner - np.roll(corner, 1, 1), axis=2).max(1) * 1.3).astype(int) + 1
    depth, light = np.full(size * size, -1e9), np.zeros(size * size)
    seen = np.maximum(0, n @ KEY)
    shade = (0.3 + 0.13 * n[:, 1] + 0.05 * n[:, 2]) * (0.25 + 0.75 * open_) + 0.62 * seen * (0.55 + 0.45 * open_) + 0.1 * np.maximum(0, n[:, 0]) * open_
    for k in np.unique(steps):
        of = faces[steps == k]
        i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1))
        keep = i + j <= k
        a, b = (i[keep] / k)[None, :, None], (j[keep] / k)[None, :, None]
        q = corner[steps == k]
        spot = (q[:, None, 0] * (1 - a - b) + q[:, None, 1] * a + q[:, None, 2] * b).reshape(-1, 3)
        tone = (shade[of[:, 0], None] * (1 - a - b)[..., 0] + shade[of[:, 1], None] * a[..., 0] + shade[of[:, 2], None] * b[..., 0]).ravel()
        cell = spot[:, 1].astype(int).clip(0, size - 1) * size + spot[:, 0].astype(int).clip(0, size - 1)
        order = np.argsort(spot[:, 2])
        cell, far, tone = cell[order], spot[order, 2], tone[order]
        near = np.full(size * size, -1e9)
        near[cell] = far
        put = np.zeros(size * size)
        put[cell] = tone
        wins = near > depth
        depth[wins], light[wins] = near[wins], put[wins]
    there = (depth > -1e8).reshape(size, size).astype(float)
    small = lambda v: v.reshape(TILE, FINER, TILE, FINER).mean((1, 3))
    clear, tone = small(there), small(light.reshape(size, size) * there)
    tone = np.clip(np.where(clear > 0, tone / np.maximum(clear, 1e-6), 0), 0, 1) ** 0.75
    stone = np.stack([tone * 255, tone * 250, tone * 241, clear * 255], 2)
    return Image.fromarray(stone.round().astype("u1"), "RGBA")


def main():
    all_ = shapes()
    sheet = Image.new("RGBA", (COLUMNS * TILE, -(-len(all_["order"]) // COLUMNS) * TILE))
    for i, name in enumerate(all_["order"]):
        if name in all_["plain"]:
            m = {k: np.array(v) for k, v in all_["plain"][name].items()}
            picture = draw(m["at"].reshape(-1, 3), m["normal"].reshape(-1, 3), m["open"], m["faces"].reshape(-1, 3), TURNED.get(name, 0.45))
        else:
            picture = draw(*figure(name), all_["yaw"][name])
        sheet.paste(picture, (i % COLUMNS * TILE, i // COLUMNS * TILE))
    out = WORLD / "shapes.webp"
    sheet.save(out, quality=82, method=6)
    print(out, len(all_["order"]), "shapes,", out.stat().st_size // 1024, "kB")


main()
