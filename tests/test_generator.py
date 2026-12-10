"""Tests for one-shot deck generation (notes -> slides & LLM prompt -> slides)."""

from __future__ import annotations

import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.api.app import create_app
from backend.ingestion.generator import GeneratedSlide, render_slide_png, slides_from_notes
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from tests.fakes import FakeSTT, FakeTTS

SAMPLE_NOTES = """# Options Pricing Notes

## Black-Scholes Assumptions
- Frictionless markets with **constant volatility** and continuous trading
- Stock price follows **Geometric Brownian Motion** (`GBM`)
> Under risk-neutral pricing, the drift equals the risk-free rate r.

## Put-Call Parity
- Static replication ties European calls and puts together
C - P = S - K * exp(-r * T)
- Violation creates an immediate riskless arbitrage trade

## Delta Hedging & Gamma
- **Delta** measures first-order sensitivity to spot price
- **Gamma** captures curvature and rebalancing cost
"""


def test_slides_from_notes_and_render_png():
    deck = slides_from_notes(SAMPLE_NOTES)
    assert deck.title == "Options Pricing Notes"
    assert len(deck.slides) == 3
    assert "Black-Scholes Assumptions" == deck.slides[0].heading
    assert "C - P = S - K * exp(-r * T)" in deck.slides[1].formula_or_callout
    assert any("constant volatility" in k.lower() for k in deck.slides[0].key_concepts)

    png = render_slide_png(
        GeneratedSlide(
            heading="Credit Default Swaps",
            subtitle="Pricing protection leg with hazard intensity",
            bullets=["Protection buyer pays running spread", "Seller covers loss (1 - R) upon default"],
            formula_or_callout="PV_prot = (1 - R) * integral exp(-(r + lambda)t) lambda dt",
            takeaway="Higher hazard rate increases fair CDS spread.",
            chapter_title="Credit Derivatives",
            key_concepts=["Hazard rate", "Recovery R"],
        ),
        index=0,
        total=4,
        deck_title="Credit Default Swaps",
    )
    img = Image.open(io.BytesIO(png))
    assert img.format == "PNG"
    assert img.size == (1600, 900)


def test_generate_project_offline_from_notes(settings):
    offline_settings = settings.model_copy(update={"llm_provider": "none"})
    with TestClient(create_app(Services.from_settings(offline_settings))) as client:
        # Empty request rejected
        assert client.post("/api/projects/generate", json={"prompt": "", "notes": ""}).status_code == 422
        # Prompt-only without key returns 503
        assert client.post("/api/projects/generate", json={"prompt": "Explain Black-Scholes"}).status_code == 503
        # Notes-only generates slides + PNGs + syllabus offline
        resp = client.post(
            "/api/projects/generate",
            json={"notes": SAMPLE_NOTES, "depth": "math"},
        )
        assert resp.status_code == 201, resp.text
        created = resp.json()
        assert created["title"] == "Options Pricing Notes"
        assert created["total_slides"] == 3
        assert created["chapters_total"] >= 1

        detail = client.get(f"/api/projects/{created['project_id']}").json()
        assert detail["target_depth"] == "math"
        assert len(detail["syllabus"]) >= 1
        assert len(detail["syllabus"][0]["concepts"]) >= 1
        assert detail["readiness"]["concepts_total"] >= 1

        png_resp = client.get(f"/api/projects/{created['project_id']}/slides/0.png")
        assert png_resp.status_code == 200
        assert Image.open(io.BytesIO(png_resp.content)).size == (1600, 900)


def test_generate_project_from_prompt_with_mock_llm(settings):
    mock = MockProvider()
    mock.push(
        reply(
            json.dumps(
                {
                    "title": "Transformer Attention",
                    "slides": [
                        {
                            "heading": "Scaled Dot-Product Attention",
                            "subtitle": "How tokens route context",
                            "bullets": ["Queries match against keys", "Scale dot products by sqrt(d_k)", "Softmax yields convex weights"],
                            "formula_or_callout": "Attn(Q,K,V) = softmax(QK^T / sqrt(d_k)) V",
                            "takeaway": "Scaling avoids vanishing softmax gradients.",
                            "chapter_title": "Core Attention",
                            "key_concepts": ["QKV projection", "Scaling factor"],
                        },
                        {
                            "heading": "Multi-Head Projections",
                            "subtitle": "Parallel representation subspaces",
                            "bullets": ["Each head attends independently", "Outputs concatenate and project"],
                            "formula_or_callout": "MHA = Concat(head_1..head_h) W_O",
                            "takeaway": "Heads specialize across syntax and long-range links.",
                            "chapter_title": "Core Attention",
                            "key_concepts": ["Multi-head attention"],
                        },
                        {
                            "heading": "KV Cache in Decode",
                            "subtitle": "Trading memory bandwidth for speed",
                            "bullets": ["Cache past K/V tensors", "Autoregressive decode hits HBM bandwidth"],
                            "formula_or_callout": "Memory ~ 2 * L * n_kv * d_h * seq",
                            "takeaway": "GQA shrinks KV cache footprint.",
                            "chapter_title": "Inference",
                            "key_concepts": ["KV cache", "Grouped-Query Attention"],
                        },
                    ],
                }
            )
        )
    )
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=FakeSTT(), tts=FakeTTS())
    with TestClient(create_app(svc)) as client:
        resp = client.post(
            "/api/projects/generate",
            json={"prompt": "Teach me transformer attention and KV caching", "depth": "implementation", "slide_count": 3},
        )
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body["title"] == "Transformer Attention"
        assert body["total_slides"] == 3
        assert body["chapters_total"] == 2
        assert mock.requests and mock.requests[0].response_schema is not None
