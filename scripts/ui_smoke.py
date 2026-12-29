"""Browser smoke test for the built app (no API key needed).

  uv run python -m backend.api                        # terminal 1 (after `npm run build` in frontend/)
  uv run --with playwright python scripts/ui_smoke.py  # terminal 2

It uses your installed Chrome (or --chrome PATH) with a fake microphone and checks, in order:
  1. first visit: choose a way of working; upload a generated 3-slide PDF; the lesson opens and connects
  2. arrow-key slide navigation; the three layouts by number key
  3. a typed question gets a reply (without a key: a clear error with "Try again")
  4. holding the microphone button records; hands-free starts (VAD model + ONNX WASM load from /vad/)
  5. the sketchpad opens (mode -> WHITEBOARD_CRITIQUE), a drawn box is sent as a PNG, closing returns to EXPLAIN
  6. a tool turned off in settings leaves the screen, and stays off after a reload
  7. the outline builds chapters (without a key: a clear error); notes open, and what is written is kept
  8. browser Back, and a link to a topic that was deleted
Screenshots go to --out. Exit code 0 = all passed.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import sys
import time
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
        sent: list[dict] = []
        modes: list[str] = []

        def on_received(frame: str | bytes) -> None:
            if isinstance(frame, str) and (msg := json.loads(frame)).get("mode"):
                modes.append(msg["mode"])

        def on_socket(ws) -> None:
            ws.on("framesent", lambda f: sent.append(json.loads(f)) if isinstance(f, str) else None)
            ws.on("framereceived", on_received)

        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("websocket", on_socket)

        async def sent_types(kind: str) -> list[dict]:
            await page.wait_for_timeout(300)
            return [m for m in sent if m.get("type") == kind]

        await page.goto(url)
        await page.set_input_files("input[type=file]", str(pdf))
        await page.wait_for_selector(".slide-frame img", timeout=30000)
        await page.wait_for_selector("textarea[aria-label='Message the tutor']:enabled", timeout=20000)
        check("upload opens a connected lesson", True)
        await page.screenshot(path=out / "1_lesson.png")

        await page.keyboard.press("ArrowRight")
        check("arrow key moves to slide 2", "2 of 3" in await page.inner_text(".slide-count"))
        for key, layout in (("2", "chat"), ("3", "slides"), ("1", "split")):
            await page.keyboard.press(key)
            await page.wait_for_selector(f".layout-{layout}", timeout=5000)
            check(f"key {key} switches to the {layout} layout", True)
            await page.wait_for_timeout(1000)  # the slide travels to its new place

        await page.fill("textarea[aria-label='Message the tutor']", "Why is decode memory bound?")
        await page.keyboard.press("Enter")
        await page.wait_for_selector(".say.tutor, .toast[role=alert]", timeout=60000)
        error = await page.locator(".toast[role=alert]").count()
        check("typed question gets a reply or a clear error", True,
              (await page.inner_text(".toast[role=alert]")).replace("\n", " ") if error else "tutor replied")
        if error:
            check("a failed turn offers Try again", await page.locator(".toast button:has-text('Try again')").count() == 1)
        await page.screenshot(path=out / "2_after_question.png")

        await page.hover("button[aria-label='Hold to talk']")
        await page.mouse.down()
        await page.wait_for_selector("button[aria-label='Hold to talk'][aria-pressed=true]", timeout=10000)
        await page.wait_for_timeout(1200)
        await page.mouse.up()
        check("holding the microphone button sends speech", bool(await sent_types("utterance")))

        await page.click("button[aria-label=Settings]")
        await page.click("[role=radiogroup][aria-label='How you talk to it'] button:has-text('Hands')")
        await page.click(".sheet button[aria-label='Close settings']")
        await page.click(".composer .mic-btn")
        await page.wait_for_selector(".composer .mic-btn[aria-pressed=true]", timeout=20000)
        check("hands-free starts listening", True)
        await page.click(".composer .mic-btn")

        await page.click("button[aria-label=Sketchpad]")
        await page.wait_for_selector(".excalidraw canvas", timeout=20000)
        await page.wait_for_timeout(500)
        check("the sketchpad switches mode", modes[-1] == "WHITEBOARD_CRITIQUE", modes[-1])
        await page.click(".excalidraw [title^=Rectangle]")
        box = await page.locator(".whiteboard .canvas").bounding_box()
        await page.mouse.move(box["x"] + 300, box["y"] + 250)
        await page.mouse.down()
        await page.mouse.move(box["x"] + 580, box["y"] + 420, steps=8)
        await page.mouse.up()
        await page.click("button:has-text('Show the tutor')")
        await page.screenshot(path=out / "3_sketchpad.png")
        await page.wait_for_selector("text=Sent.", timeout=10000)
        boards = await sent_types("whiteboard")
        png = base64.b64decode(boards[-1]["png"]) if boards else b""
        check("a drawn sketch is sent as PNG", png.startswith(b"\x89PNG"), f"{len(png)} bytes")
        await page.screenshot(path=out / "3_sketchpad.png")
        await page.click(".whiteboard button:has-text('Close')")
        await page.wait_for_timeout(500)
        check("closing it returns to explaining", modes[-1] == "EXPLAIN", modes[-1])

        await page.click("button[aria-label=Settings]")
        await page.click(".set-row:has-text('Sketchpad') [role=switch]")
        await page.click(".sheet button[aria-label='Close settings']")
        gone = await page.locator("button[aria-label=Sketchpad]").count() == 0
        await page.reload()
        await page.wait_for_selector("button[aria-label=Settings]", timeout=20000)
        still_gone = await page.locator("button[aria-label=Sketchpad]").count() == 0
        check("a tool turned off in settings goes away and stays away", gone and still_gone)
        if await page.locator(".study").count() == 0:
            await page.click(".topic-main >> nth=0")
            await page.wait_for_selector(".slide-frame img", timeout=20000)

        await page.click("button[aria-label=Outline]")
        await page.click(".sheet button:has-text('Make the outline')")
        await page.wait_for_selector(".outline > li, .toast[role=alert], .sheet .error-text", timeout=60000)
        built = await page.locator(".outline > li").count()
        check("the outline builds or explains why not", True, f"{built} chapters" if built else "clear error")
        await page.click("button[aria-label=Notes]")
        await page.wait_for_selector(".sheet:has-text('Notes')", timeout=20000)
        check("the notes open", True)
        await page.fill(".sheet input, .sheet textarea", "Keys and values are kept")
        await page.keyboard.press("Enter")
        await page.wait_for_selector(".sheet .note-text:has-text('Keys and values are kept')", timeout=5000)
        await page.reload()
        await page.wait_for_selector(".slide-frame img", timeout=20000)
        await page.click("button[aria-label=Notes]")
        await page.wait_for_selector(".sheet .note-text:has-text('Keys and values are kept')", timeout=10000)
        check("a note survives a reload", True)
        await page.screenshot(path=out / "4_notes.png")
        await page.click("button[aria-label$='back to your topics']")
        await page.wait_for_selector(".topic-main", timeout=10000)
        await page.go_back()
        await page.wait_for_selector(".study", timeout=10000)
        check("the browser's Back button returns to the lesson", True)
        await page.goto(f"{url}/#no-such-topic")
        await page.reload()
        await page.wait_for_selector("text=isn't here any more", timeout=10000)
        check("a dead link leads home and says why", True)
        folder = f"Folder {int(time.time())}"
        await page.click(".shelf-folders button:has-text('Folder')" if await page.locator(".shelf-folders button:has-text('Folder')").count() else "[aria-label^='More for']")
        if not await page.locator("[role=dialog]").count():  # no folders yet: the first one is made from a topic's menu
            await page.click("text=Move to a folder")
        await page.locator("[role=dialog] input[type=text], [role=dialog] input:not([type])").first.fill(folder)
        await page.keyboard.press("Enter")
        await page.wait_for_selector(f":is(.folder, .file, .shelf-folder):has-text('{folder}')", timeout=10000)
        check("a folder can be made", True)
        await page.click("[role=radio][title='List']")
        await page.wait_for_selector(f".folder:has-text('{folder}')", timeout=10000)
        await page.click("[role=radio][title='Folders']")
        await page.wait_for_selector(f".file:has-text('{folder}')", timeout=10000)
        check("topics show as a list and as folders", True)
        await page.goto(f"{url}/#/map")
        await page.wait_for_selector(".map-tools, .map-empty", timeout=10000)
        flat = page.locator(".map-tools >> text=2D")
        if await flat.count():
            await flat.click()
            check("the map lies down flat", "2D" in (await page.locator(".map-chart canvas").get_attribute("aria-label") or ""))
        else:
            check("the map says what will be on it", True)
        await page.screenshot(path=out / "5_map.png")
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
