"""Images generated in code for the eval fixtures (no binary files in the repo)."""

from __future__ import annotations

import io

from PIL import Image, ImageDraw, ImageFont


def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow < 10.1
        return ImageFont.load_default()


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_slide_png(title: str, body: str = "") -> bytes:
    img = Image.new("RGB", (1280, 720), "white")
    d = ImageDraw.Draw(img)
    d.text((60, 50), title, fill="black", font=_font(48))
    y = 160
    for line in body.split("\n"):
        d.text((60, y), line, fill="black", font=_font(30))
        y += 46
    return png_bytes(img)


def make_whiteboard_png() -> bytes:
    """Two boxes, A (left) and B (right). The arrow points from B to A (A <-- B),
    but the label claims "Data flows from A to B": the error to catch."""
    img = Image.new("RGB", (1000, 500), "white")
    d = ImageDraw.Draw(img)
    big, small = _font(64), _font(36)
    d.rectangle((80, 160, 300, 320), outline="black", width=6)
    d.rectangle((700, 160, 920, 320), outline="black", width=6)
    d.text((165, 200), "A", fill="black", font=big)
    d.text((785, 200), "B", fill="black", font=big)
    d.line((690, 240, 320, 240), fill="black", width=6)  # shaft from B toward A
    d.polygon([(310, 240), (350, 215), (350, 265)], fill="black")  # head at A
    d.text((250, 380), "Data flows from A to B", fill="black", font=small)
    return png_bytes(img)
