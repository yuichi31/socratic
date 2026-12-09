"""Browser smoke test for the built app (no API key needed).

  uv run python -m backend.api                        # terminal 1 (after `npm run build` in frontend/)
  uv run --with playwright python scripts/ui_smoke.py  # terminal 2

It uses your installed Chrome (or --chrome PATH) with a fake microphone and
checks, in order:
  1. upload a generated 3-slide PDF; the study view opens and connects
  2. arrow-key slide navigation
  3. a typed question reaches the server (without a key: a clear error banner with "Try again")
  4. the mic starts (VAD model + ONNX WASM load from /vad/)
  5. the whiteboard opens (mode -> WHITEBOARD_CRITIQUE), a drawn box is sent as a PNG
  6. closing the whiteboard returns to EXPLAIN
  7. the Course tab builds an outline (without a key: a clear error)
  8. the Notes tab loads (Scribe notes, fact-checks, diagrams)
Screenshots go to --out. Exit code 0 = all passed.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import sys
from pathlib import Path

from playwright.async_api import async_playwright
from reportlab.lib.pagesizes import landscape, letter
from reportlab.pdfgen import canvas

SLIDES = [
    ("KV cache", "Stores keys and values for every past token"),
    ("Decode is memory bound", "Each step rereads all weights"),
    ("Batching", "One weight read serves many sequences"),
]


def sample_pdf(path: Path) -> Path:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=landscape(letter))
    for title, body in SLIDES:
        c.setFont("Helvetica-Bold", 40)
        c.drawString(60, 480, title)
        c.setFont("Helvetica", 24)
        c.drawString(60, 400, body)
        c.showPage()
    c.save()
    path.write_bytes(buf.getvalue())
    return path


async def run(url: str, out: Path, chrome: str | None) -> list[tuple[str, bool, str]]:
    results: list[tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        results.append((name, ok, detail))

    out.mkdir(parents=True, exist_ok=True)
    pdf = sample_pdf(out / "smoke_deck.pdf")
    async with async_playwright() as p:
        launch = {"executable_path": chrome} if chrome else {"channel": "chrome"}
        browser = await p.chromium.launch(
            **launch, args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
        )
        page = await browser.new_page(viewport={"width": 1400, "height": 860})
        page_errors: list[str] = []
        frames: list[str] = []
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("websocket", lambda ws: ws.on("framesent", lambda f: frames.append(f)))

        await page.goto(url)
        await page.set_input_files("input[type=file]", str(pdf))
        await page.wait_for_selector("text=connected", timeout=20000)
        check("upload opens a connected study view", await page.locator(".slide-frame img").count() == 1)
        await page.screenshot(path=out / "1_study.png")

        await page.keyboard.press("ArrowRight")
        check("arrow key moves to slide 2", await page.locator("text=2 / 3").count() == 1)

        await page.fill("input[aria-label='Message the tutor']", "Why is decode memory bound?")
        await page.click("button:has-text('Send')")
        await page.wait_for_selector(".bubble.tutor:not(.thinking), .banner.error", timeout=60000)
        tutor = await page.locator(".bubble.tutor:not(.thinking)").count()
        error = await page.locator(".banner.error").count()
        check("typed question gets a reply or a clear error", bool(tutor or error),
              (await page.inner_text(".banner.error")) if error else "tutor replied")
        if error:
            check("a failed turn offers Try again", await page.locator(".banner.error button:has-text('Try again')").count() == 1)
        await page.screenshot(path=out / "2_after_question.png")

        await page.click("button.mic")
        await page.wait_for_selector("button.mic.listening, button.mic.error", timeout=20000)
        check("mic + VAD start", await page.locator("button.mic.listening").count() == 1)

        await page.click("button:has-text('Whiteboard')")
        await page.wait_for_selector(".excalidraw canvas", timeout=20000)
        check("whiteboard switches mode", "sketch" in (await page.inner_text(".badge")).lower())
        await page.click(".excalidraw [title^=Rectangle]")
        await page.mouse.move(400, 350)
        await page.mouse.down()
        await page.mouse.move(700, 550, steps=8)
        await page.mouse.up()
        await page.click("button:has-text('Show the tutor')")
        await page.wait_for_selector("text=Sent.", timeout=10000)
        boards = [json.loads(f) for f in frames if '"whiteboard"' in f]
        png = base64.b64decode(boards[-1]["png"]) if boards else b""
        check("drawn sketch is sent as PNG", png.startswith(b"\x89PNG"), f"{len(png)} bytes")
        await page.screenshot(path=out / "3_whiteboard.png")

        await page.click(".whiteboard button:has-text('Close')")
        await page.wait_for_timeout(300)
        check("closing whiteboard returns to explaining", "explain" in (await page.inner_text(".badge")).lower())
        await page.click("[role=tab]:has-text('Course')")
        await page.click("button:has-text('Build outline')")
        await page.wait_for_selector(".chapter, .banner.error", timeout=60000)
        built = await page.locator(".chapter").count()
        check("course tab builds an outline or explains why not", bool(built or await page.locator(".banner.error").count()),
              f"{built} chapters" if built else await page.inner_text(".banner.error"))
        await page.click("[role=tab]:has-text('Notes')")
        await page.wait_for_selector(".notes-panel", timeout=20000)
        check("notes tab loads", await page.locator(".notes-panel").count() == 1)
        check("no uncaught page errors", not page_errors, "; ".join(page_errors))
        await browser.close()
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--out", type=Path, default=Path("data/ui_smoke"))
    parser.add_argument("--chrome", help="path to a Chrome/Chromium binary (default: installed Chrome)")
    args = parser.parse_args()
    results = asyncio.run(run(args.url, args.out, args.chrome))
    for name, ok, detail in results:
        print(f"[{'x' if ok else ' '}] {name}" + (f" - {detail}" if detail else ""))
    print(f"\n{sum(ok for _, ok, _ in results)}/{len(results)} checks passed; screenshots in {args.out}")
    return 0 if all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main())
