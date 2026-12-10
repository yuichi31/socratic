"""One-shot slide deck generator: turn a topic prompt or Markdown/plain notes into slide PNGs + syllabus.

No external dependencies beyond Pillow (already required for PDF ingestion).
"""

from __future__ import annotations

import io
import os
import re
from functools import lru_cache
from typing import Optional

from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, Field
from sqlalchemy.engine import Engine
from sqlmodel import Session, select

from backend.curriculum.progress import sync_chapter_concepts
from backend.db.models import ProjectRecord, SlideRecord
from backend.ingestion.pdf import IngestedSlide, deck_key, slide_key
from backend.llm.router import ModelRouter
from backend.llm.schemas import TextPart
from backend.llm.structured import generate_json
from backend.state.models import Depth, SyllabusNode
from backend.storage.base import StorageBackend

SLIDE_W = 1600
SLIDE_H = 900

BG_ALABASTER = (250, 249, 246)
SURFACE_ELEVATED = (242, 239, 233)
BORDER_SUBTLE = (224, 219, 209)
INK_DARK = (20, 23, 26)
MUTED_SLATE = (92, 102, 112)
TEAL_ACCENT = (13, 110, 100)
TEAL_SOFT = (232, 244, 242)

_FONT_CANDIDATES = {
    "sans": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ],
    "sans_bold": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ],
    "serif_bold": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf",
        "C:/Windows/Fonts/georgiab.ttf",
        "C:/Windows/Fonts/timesbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ],
    "mono": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
        "C:/Windows/Fonts/consola.ttf",
        "/System/Library/Fonts/Menlo.ttc",
    ],
}


class GeneratedSlide(BaseModel):
    heading: str
    subtitle: str = ""
    bullets: list[str] = Field(default_factory=list)
    formula_or_callout: str = ""
    takeaway: str = ""
    chapter_title: str = "Core Concepts"
    key_concepts: list[str] = Field(default_factory=list)


class GeneratedDeck(BaseModel):
    title: str
    slides: list[GeneratedSlide]


DECK_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "slides": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "heading": {"type": "string"},
                    "subtitle": {"type": "string"},
                    "bullets": {"type": "array", "items": {"type": "string"}},
                    "formula_or_callout": {"type": "string"},
                    "takeaway": {"type": "string"},
                    "chapter_title": {"type": "string"},
                    "key_concepts": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["heading", "subtitle", "bullets", "formula_or_callout", "takeaway", "chapter_title", "key_concepts"],
            },
        },
    },
    "required": ["title", "slides"],
}


@lru_cache(maxsize=32)
def _load_font(style: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in _FONT_CANDIDATES.get(style, ()):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _text_width(draw: ImageDraw.ImageDraw, text: str, font) -> float:
    try:
        return float(draw.textlength(text, font=font))
    except Exception:
        return len(text) * 14.0


def _wrap_text(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> list[str]:
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return []
    words = cleaned.split(" ")
    lines: list[str] = []
    cur = ""
    for word in words:
        candidate = f"{cur} {word}".strip()
        if _text_width(draw, candidate, font) <= max_width:
            cur = candidate
            continue
        if cur:
            lines.append(cur)
            cur = ""
        # Hard-split single very long tokens (formulas / URLs)
        if _text_width(draw, word, font) > max_width:
            piece = ""
            for ch in word:
                if _text_width(draw, piece + ch, font) <= max_width:
                    piece += ch
                else:
                    if piece:
                        lines.append(piece)
                    piece = ch
            cur = piece
        else:
            cur = word
    if cur:
        lines.append(cur)
    return lines


def render_slide_image(slide: GeneratedSlide, index: int, total: int, deck_title: str) -> Image.Image:
    """Render one editorial 1600x900 slide canvas as an RGB PIL Image."""
    img = Image.new("RGB", (SLIDE_W, SLIDE_H), BG_ALABASTER)
    draw = ImageDraw.Draw(img)

    pad_x = 104
    content_w = SLIDE_W - pad_x * 2

    # Top teal accent bar + chapter eyebrow
    draw.rounded_rectangle([pad_x, 58, pad_x + 76, 65], radius=3, fill=TEAL_ACCENT)
    f_eyebrow = _load_font("sans_bold", 20)
    f_title = _load_font("serif_bold", 50)
    f_sub = _load_font("sans", 25)
    f_bullet = _load_font("sans", 27)
    f_callout = _load_font("mono", 24)
    f_takeaway = _load_font("sans_bold", 22)
    f_footer = _load_font("sans", 19)

    eyebrow = (slide.chapter_title or deck_title).upper()[:60]
    draw.text((pad_x + 96, 48), eyebrow, fill=TEAL_ACCENT, font=f_eyebrow)

    # Heading
    y = 102
    heading_lines = _wrap_text(draw, slide.heading, f_title, content_w)[:2]
    for line in heading_lines:
        draw.text((pad_x, y), line, fill=INK_DARK, font=f_title)
        y += 62

    # Subtitle
    if slide.subtitle.strip():
        y += 4
        sub_lines = _wrap_text(draw, slide.subtitle, f_sub, content_w)[:2]
        for line in sub_lines:
            draw.text((pad_x, y), line, fill=MUTED_SLATE, font=f_sub)
            y += 35

    y += 18
    draw.line([(pad_x, y), (SLIDE_W - pad_x, y)], fill=BORDER_SUBTLE, width=2)
    y += 34

    # Reserve footer + optional callout bottom region cleanly so content never collides
    footer_y = SLIDE_H - 72
    callout_raw = slide.formula_or_callout.strip()
    callout_lines: list[str] = []
    if callout_raw:
        for raw_line in callout_raw.splitlines()[:3]:
            callout_lines.extend(_wrap_text(draw, raw_line, f_callout, content_w - 64))
        callout_lines = callout_lines[:3]
    callout_h = (len(callout_lines) * 34 + 38) if callout_lines else 0

    takeaway_lines = _wrap_text(draw, f"Key takeaway: {slide.takeaway}", f_takeaway, content_w - 36)[:2] if slide.takeaway.strip() else []
    takeaway_h = (len(takeaway_lines) * 30 + 28) if takeaway_lines else 0

    bottom_reserved = 92 + takeaway_h + (callout_h + 22 if callout_h else 0)
    bullet_limit_y = SLIDE_H - bottom_reserved

    # Main bullets
    for bullet in slide.bullets[:5]:
        b_lines = _wrap_text(draw, bullet, f_bullet, content_w - 42)[:2]
        if not b_lines:
            continue
        needed = len(b_lines) * 38 + 18
        if y + needed > bullet_limit_y and y > 280:
            break
        draw.ellipse([pad_x + 4, y + 11, pad_x + 16, y + 23], fill=TEAL_ACCENT)
        for line in b_lines:
            draw.text((pad_x + 36, y), line, fill=INK_DARK, font=f_bullet)
            y += 38
        y += 16

    # Callout / equation card
    if callout_lines:
        cy = SLIDE_H - 86 - takeaway_h - (callout_h + 14)
        draw.rounded_rectangle(
            [pad_x, cy, SLIDE_W - pad_x, cy + callout_h],
            radius=14,
            fill=TEAL_SOFT,
            outline=(176, 214, 209),
            width=2,
        )
        draw.rounded_rectangle([pad_x, cy, pad_x + 7, cy + callout_h], radius=3, fill=TEAL_ACCENT)
        ty = cy + 19
        for line in callout_lines:
            draw.text((pad_x + 30, ty), line, fill=INK_DARK, font=f_callout)
            ty += 34

    # Takeaway bar
    if takeaway_lines:
        ky = SLIDE_H - 84 - takeaway_h
        draw.rounded_rectangle(
            [pad_x, ky, SLIDE_W - pad_x, ky + takeaway_h],
            radius=10,
            fill=SURFACE_ELEVATED,
            outline=BORDER_SUBTLE,
            width=1,
        )
        ty = ky + 14
        for line in takeaway_lines:
            draw.text((pad_x + 20, ty), line, fill=INK_DARK, font=f_takeaway)
            ty += 30

    # Footer
    draw.line([(pad_x, footer_y - 14), (SLIDE_W - pad_x, footer_y - 14)], fill=BORDER_SUBTLE, width=1)
    draw.text((pad_x, footer_y), deck_title[:68], fill=MUTED_SLATE, font=f_footer)
    counter = f"{index + 1} / {total}"
    cw = _text_width(draw, counter, f_footer)
    draw.text((SLIDE_W - pad_x - cw, footer_y), counter, fill=MUTED_SLATE, font=f_footer)
    return img


def render_slide_png(slide: GeneratedSlide, index: int, total: int, deck_title: str) -> bytes:
    """Render one GeneratedSlide into PNG bytes."""
    buf = io.BytesIO()
    render_slide_image(slide, index, total, deck_title).save(buf, format="PNG")
    return buf.getvalue()


def _clean_md(text: str) -> str:
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"__(.+?)__", r"\1", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    return " ".join(text.split()).strip()


def _extract_concepts(text: str) -> list[str]:
    terms: list[str] = []
    seen: set[str] = set()
    for match in re.findall(r"(?:\*\*([^*]{2,40})\*\*|`([^`]{2,40})`)", text):
        cand = (match[0] or match[1]).strip()
        if cand and cand.lower() not in seen and len(terms) < 5:
            seen.add(cand.lower())
            terms.append(cand)
    if not terms:
        for cand in re.findall(r"\b[A-Z][a-zA-Z0-9\-]{2,}(?:\s+[A-Z][a-zA-Z0-9\-]{2,})?", text):
            c = cand.strip()
            if c.lower() not in seen and len(terms) < 4:
                seen.add(c.lower())
                terms.append(c)
    return terms[:5]


def slides_from_notes(notes: str, title: Optional[str] = None, max_slides: int = 8) -> GeneratedDeck:
    """Deterministically parse Markdown or plain notes into structured slides (works offline without an API key)."""
    raw = (notes or "").replace("\r\n", "\n").strip()
    if not raw:
        raise ValueError("notes cannot be empty")

    deck_title = (title or "").strip()
    sections: list[tuple[str, list[str]]] = []
    cur_heading = ""
    cur_lines: list[str] = []

    for line in raw.splitlines():
        h1 = re.match(r"^#\s+(.+)$", line)
        h2 = re.match(r"^#{2,3}\s+(.+)$", line)
        if h1:
            if cur_heading or cur_lines:
                sections.append((cur_heading or deck_title or "Overview", cur_lines))
                cur_lines = []
            h1_title = _clean_md(h1.group(1))
            if not deck_title:
                deck_title = h1_title
            cur_heading = h1_title
        elif h2:
            if cur_heading or cur_lines:
                sections.append((cur_heading or deck_title or "Overview", cur_lines))
                cur_lines = []
            cur_heading = _clean_md(h2.group(1))
        else:
            cur_lines.append(line)

    if cur_heading or cur_lines:
        sections.append((cur_heading or deck_title or "Key Concepts", cur_lines))

    # Drop empty preamble sections (e.g. a lone # H1 followed immediately by ## Section 1)
    sections = [(h, lines) for h, lines in sections if any(l.strip() for l in lines)]
    if not sections:
        sections = [(deck_title or "Overview", raw.splitlines())]

    # If plain text had only 1 big section without subheadings, split paragraphs cleanly
    if len(sections) == 1 and len(raw.splitlines()) > 6:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", "\n".join(sections[0][1])) if p.strip()]
        if len(paragraphs) >= 3:
            base = sections[0][0]
            sections = [(_clean_md(p.splitlines()[0].lstrip("-*•# "))[:54] or base, p.splitlines()) for p in paragraphs]

    if not deck_title:
        first_h = sections[0][0]
        deck_title = first_h[:64] if first_h and first_h != "Overview" else "Study Deck"

    slides: list[GeneratedSlide] = []
    for idx, (heading, lines) in enumerate(sections[:max_slides]):
        bullets: list[str] = []
        callout_parts: list[str] = []
        takeaway = ""
        in_code = False
        code_buf: list[str] = []
        raw_section = "\n".join(lines)

        for ln in lines:
            s = ln.strip()
            if s.startswith("```"):
                if in_code:
                    if code_buf and not callout_parts:
                        callout_parts = code_buf[:3]
                    code_buf = []
                    in_code = False
                else:
                    in_code = True
                continue
            if in_code:
                code_buf.append(ln.rstrip())
                continue
            if not s:
                continue
            if s.startswith(">"):
                q = _clean_md(s.lstrip("> "))
                if q and not takeaway:
                    takeaway = q
                elif q:
                    callout_parts.append(q)
                continue
            if "=" in s and len(s) <= 84 and not s.startswith(("-", "*")) and not callout_parts:
                callout_parts.append(_clean_md(s))
                continue
            b = re.sub(r"^(?:[-*•]|\d+[.)])\s+", "", s)
            clean_b = _clean_md(b)
            if clean_b:
                bullets.append(clean_b)

        if not bullets and takeaway:
            bullets = [takeaway]
            takeaway = ""
        if not bullets:
            bullets = [heading]
        if not takeaway and len(bullets) > 1:
            takeaway = bullets[-1]

        concepts = _extract_concepts(f"{heading}\n{raw_section}")
        if not concepts:
            concepts = [heading[:48]]
        chapter_title = f"Part {1 if idx < max(2, len(sections[:max_slides]) // 2) else 2}" if len(sections) >= 4 else deck_title

        slides.append(
            GeneratedSlide(
                heading=heading[:72],
                subtitle=f"Structured from your notes · Section {idx + 1}",
                bullets=bullets[:4],
                formula_or_callout="\n".join(callout_parts[:2]),
                takeaway=takeaway[:140],
                chapter_title=chapter_title,
                key_concepts=concepts,
            )
        )

    return GeneratedDeck(title=deck_title[:80], slides=slides)


def _slide_text(slide: GeneratedSlide) -> str:
    parts = [slide.heading]
    if slide.subtitle:
        parts.append(slide.subtitle)
    parts.extend(f"- {b}" for b in slide.bullets)
    if slide.formula_or_callout:
        parts.append(slide.formula_or_callout)
    if slide.takeaway:
        parts.append(f"Takeaway: {slide.takeaway}")
    return "\n".join(parts)


async def generate_deck_with_llm(
    router: ModelRouter,
    *,
    prompt: str,
    notes: str = "",
    depth: Depth = "intuition",
    slide_count: int = 6,
) -> GeneratedDeck:
    """Use structured JSON generation to author a coherent Socratic slide deck."""
    role = "scribe_fast" if router.settings.model_for("scribe_fast") else "teacher_fast"
    instructions = [
        f"Create a crisp {slide_count}-slide lecture deck at {depth} depth.",
        "Each slide must teach one concrete concept concisely (3-4 short bullets, <= 16 words per bullet).",
        "Include a formula_or_callout (key equation, pseudocode, or mental model snippet) whenever helpful.",
        "Group slides naturally into 2-4 consecutive chapter_title groups and list 2-5 key_concepts per slide.",
    ]
    if prompt.strip():
        instructions.append(f"Student learning goal:\n{prompt.strip()[:2000]}")
    if notes.strip():
        instructions.append(f"Student notes / source material to structure cleanly:\n{notes.strip()[:12000]}")

    deck = await generate_json(
        router,
        role,
        [TextPart(text="\n\n".join(instructions))],
        DECK_SCHEMA,
        GeneratedDeck,
        system="You author clear, high-signal academic lecture slides for a one-on-one Socratic tutor. Return only JSON.",
        purpose="deck.generate",
    )
    if not deck.slides:
        raise ValueError("generated deck had no slides")
    return deck


def _build_chapters_from_generated(slides: list[GeneratedSlide], depth: Depth) -> list[SyllabusNode]:
    """Group generated slides into contiguous chapters with initialized subtopic scores."""
    if not slides:
        return []
    groups: list[tuple[str, int, int, list[str]]] = []
    for idx, s in enumerate(slides):
        ch_title = (s.chapter_title or "").strip() or "Core Concepts"
        if groups and groups[-1][0].lower() == ch_title.lower():
            t, start, _end, terms = groups[-1]
            for k in s.key_concepts:
                if k.strip() and k.strip() not in terms:
                    terms.append(k.strip())
            groups[-1] = (t, start, idx, terms)
        else:
            groups.append((ch_title, idx, idx, [k.strip() for k in s.key_concepts if k.strip()]))

    # If the generator put every slide into its own single-slide chapter, merge into ~2-3 balanced chapters
    if len(groups) > 4 and len(groups) == len(slides):
        mid = len(slides) // 2
        merged = [
            (slides[0].chapter_title or "Foundations", 0, mid - 1, [k for s in slides[:mid] for k in s.key_concepts]),
            (slides[mid].chapter_title or "Applications", mid, len(slides) - 1, [k for s in slides[mid:] for k in s.key_concepts]),
        ]
        groups = merged

    nodes: list[SyllabusNode] = []
    for i, (ch_title, start, end, terms) in enumerate(groups):
        deduped: list[str] = []
        seen: set[str] = set()
        for t in terms:
            if t.lower() not in seen:
                seen.add(t.lower())
                deduped.append(t)
        node = SyllabusNode(
            chapter_id=f"ch_{i + 1}",
            title=ch_title[:64],
            slide_range=(start, end),
            depth=depth,
            summary=slides[start].subtitle or slides[start].heading,
            key_concepts=deduped[:8] or [ch_title[:48]],
        )
        sync_chapter_concepts(node)
        nodes.append(node)
    return nodes


def ingest_generated_deck(
    user_id: str,
    project_id: str,
    deck: GeneratedDeck,
    depth: Depth,
    storage: StorageBackend,
    db_session: Session,
) -> tuple[list[IngestedSlide], list[SyllabusNode]]:
    """Render generated slides to PNG + PDF archive, store SlideRecords, and derive SyllabusNodes."""
    total = len(deck.slides)
    images: list[Image.Image] = []
    slides: list[IngestedSlide] = []

    for index, slide in enumerate(deck.slides):
        img = render_slide_image(slide, index, total, deck.title)
        images.append(img)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        key = storage.save_bytes(slide_key(user_id, project_id, index), buf.getvalue())
        slides.append(IngestedSlide(index, _slide_text(slide), key))

    if images:
        pdf_buf = io.BytesIO()
        images[0].save(pdf_buf, format="PDF", resolution=144.0, save_all=True, append_images=images[1:])
        storage.save_bytes(deck_key(user_id, project_id), pdf_buf.getvalue())

    stale = db_session.exec(
        select(SlideRecord).where(SlideRecord.user_id == user_id, SlideRecord.project_id == project_id)
    ).all()
    for row in stale:
        db_session.delete(row)
    db_session.flush()
    for s in slides:
        db_session.add(
            SlideRecord(
                user_id=user_id,
                project_id=project_id,
                slide_index=s.slide_index,
                text_content=s.text_content,
                image_asset_key=s.image_asset_key,
            )
        )
    project = db_session.get(ProjectRecord, (user_id, project_id))
    if project is not None:
        project.deck_asset_key = deck_key(user_id, project_id)
        project.total_slides = len(slides)
        db_session.add(project)
    db_session.flush()

    return slides, _build_chapters_from_generated(deck.slides, depth)
