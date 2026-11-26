import io

import pytest
from PIL import Image
from reportlab.lib.pagesizes import landscape, letter
from reportlab.pdfgen import canvas
from sqlmodel import Session, select

from backend.db import ProjectRecord, SlideRecord
from backend.ingestion import IngestionError, LibreOfficeNotFound, convert_pptx_to_pdf, ingest_pdf
from backend.ingestion import pptx as pptx_mod


def make_pdf(pages: list[str]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=landscape(letter))
    for text in pages:
        c.setFont("Helvetica", 28)
        c.drawString(72, 400, text)
        c.showPage()
    c.save()
    return buf.getvalue()


def test_ingest_two_page_pdf(engine, storage, manager):
    manager.create_project("proj_1", title="Deck")
    pdf = make_pdf(["Prefill is compute bound", "Decode is memory bound"])
    with Session(engine) as db:
        slides = ingest_pdf("local", "proj_1", pdf, storage, db)
        db.commit()

    assert [s.slide_index for s in slides] == [0, 1]
    assert "Prefill is compute bound" in slides[0].text_content
    assert "Decode is memory bound" in slides[1].text_content
    for s in slides:
        png = storage.load_bytes(s.image_asset_key)
        img = Image.open(io.BytesIO(png))
        assert img.format == "PNG" and img.width > img.height  # landscape slide
    assert storage.load_bytes("local/projects/proj_1/deck.pdf") == pdf

    with Session(engine) as db:
        rows = db.exec(select(SlideRecord).order_by(SlideRecord.slide_index)).all()
        project = db.get(ProjectRecord, ("local", "proj_1"))
    assert [r.slide_index for r in rows] == [0, 1]
    assert rows[1].text_content == slides[1].text_content
    assert project.total_slides == 2
    assert project.deck_asset_key == "local/projects/proj_1/deck.pdf"


def test_reingest_replaces_slides(engine, storage):
    with Session(engine) as db:
        ingest_pdf("local", "p", make_pdf(["a", "b", "c"]), storage, db)
        ingest_pdf("local", "p", make_pdf(["only one"]), storage, db)
        db.commit()
        rows = db.exec(select(SlideRecord)).all()
    assert len(rows) == 1 and "only one" in rows[0].text_content


def test_rejects_non_pdf(engine, storage):
    with Session(engine) as db, pytest.raises(IngestionError):
        ingest_pdf("local", "p", b"not a pdf", storage, db)


def test_pptx_missing_libreoffice(tmp_path, monkeypatch):
    deck = tmp_path / "deck.pptx"
    deck.write_bytes(b"fake")
    monkeypatch.setattr(pptx_mod, "find_soffice", lambda: None)
    with pytest.raises(LibreOfficeNotFound, match="libreoffice.org"):
        convert_pptx_to_pdf(deck)


def test_pptx_missing_file(tmp_path):
    with pytest.raises(FileNotFoundError):
        convert_pptx_to_pdf(tmp_path / "missing.pptx")

