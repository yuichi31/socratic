"""Render authored slides to PNG in a real browser, and audit their layout.

Slides are HTML, SVG and MathML, drawn by the slide engine, so they need a real browser.
``ChromeRenderer`` starts the student's own Chrome or Edge headless and drives
it over the DevTools protocol (via ``websockets``, already a dependency), so
no browser download or extra package is needed. Set SLIDE_BROWSER to a
browser binary to override discovery.

Each render also runs the layout audit (``audit.py``) in the page; its issues
drive one repair pass in the pipeline.

The network is blocked in the page: authored slides can't load anything.
"""

from __future__ import annotations

import asyncio
import base64
import itertools
import json
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional, Protocol

from backend.authoring.audit import AUDIT_JS, Anchor, parse_audit
from backend.authoring.design import SLIDE_H, SLIDE_W

LAUNCH_TIMEOUT_S = 20
RENDER_TIMEOUT_S = 30
PIXEL_RATIO = 2  # slides are looked at full screen on dense displays, and printed


class RendererUnavailable(RuntimeError):
    """No usable browser: tell the student to install Chrome/Edge or set SLIDE_BROWSER."""


@dataclass
class RenderResult:
    png: bytes
    text: str = ""
    issues: list[str] = field(default_factory=list)
    coverage: float = 1.0
    anchors: list[Anchor] = field(default_factory=list)
    html: str = ""  # what the slide engine drew, ready to store

    @property
    def ok(self) -> bool:
        return not self.issues


class SlideRenderer(Protocol):
    async def render(self, page_html: str) -> RenderResult: ...


# ---------------------------------------------------------------------------
# browser discovery

_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
]
_ON_PATH = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "msedge", "chrome"]


def _exists(path: str) -> bool:
    try:
        return Path(path).is_file()
    except OSError:  # e.g. a Windows path probed from a sandbox that may not stat it
        return False


def find_browser(override: Optional[str] = None) -> Optional[str]:
    """The browser used to draw slides: ``override`` (SLIDE_BROWSER) or the first Chrome / Edge found."""
    if override:
        return override if _exists(override) or shutil.which(override) else None
    for path in _CANDIDATES:
        if path and _exists(path):
            return path
    for name in _ON_PATH:
        found = shutil.which(name)
        if found:
            return found
    return None


# ---------------------------------------------------------------------------
# DevTools-protocol renderer


class ChromeRenderer:
    """One headless browser for a batch of renders. Use as ``async with ChromeRenderer() as r``."""

    def __init__(self, binary: Optional[str] = None, *, max_parallel: int = 3) -> None:
        self.binary = find_browser(binary or os.environ.get("SLIDE_BROWSER"))
        self._proc: Optional[subprocess.Popen] = None
        self._profile: Optional[str] = None
        self._ws: Any = None
        self._ids = itertools.count(1)
        self._pending: dict[int, asyncio.Future] = {}
        self._reader: Optional[asyncio.Task] = None
        self._slots = asyncio.Semaphore(max_parallel)
        self._tmp: Optional[tempfile.TemporaryDirectory] = None

    async def __aenter__(self) -> "ChromeRenderer":
        await self.start()
        return self

    async def __aexit__(self, *exc) -> None:
        await self.close()

    async def start(self) -> None:
        import websockets

        if not self.binary:
            raise RendererUnavailable(
                "Generating slides needs Chrome or Edge to draw them. Install one, or set SLIDE_BROWSER in .env "
                "to the browser's path."
            )
        self._profile = tempfile.mkdtemp(prefix="socratic-render-")
        self._tmp = tempfile.TemporaryDirectory(prefix="socratic-slides-")
        args = [
            self.binary, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={self._profile}",
            "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu",
            "--hide-scrollbars", "--mute-audio", "--disable-background-networking", "--force-color-profile=srgb",
            "--disable-component-update", "--disable-sync", "--disable-default-apps", "--disable-domain-reliability",
            "--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication",
            "about:blank",
        ]
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            args.insert(1, "--no-sandbox")  # Chrome refuses to run as root otherwise (containers)
        self._proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            port_file = Path(self._profile) / "DevToolsActivePort"
            for _ in range(int(LAUNCH_TIMEOUT_S / 0.1)):
                if port_file.exists() and len(port_file.read_text().splitlines()) >= 2:
                    break
                if self._proc.poll() is not None:
                    raise RendererUnavailable(f"the browser at {self.binary} exited at start (code {self._proc.returncode})")
                await asyncio.sleep(0.1)
            else:
                raise RendererUnavailable(f"the browser at {self.binary} did not start within {LAUNCH_TIMEOUT_S} s")
            port, path = port_file.read_text().splitlines()[:2]
            self._ws = await websockets.connect(f"ws://127.0.0.1:{port}{path}", max_size=None)
            self._reader = asyncio.create_task(self._read())
        except BaseException:
            await self.close()
            raise

    async def close(self) -> None:
        if self._reader:
            self._reader.cancel()
        if self._ws is not None:
            try:  # the browser closes before it can answer, so don't wait for a reply
                await asyncio.wait_for(self._send("Browser.close"), 2)
            except Exception:
                pass
            try:
                await self._ws.close()
            except Exception:
                pass
        if self._proc is not None:
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
                try:
                    self._proc.wait(timeout=2)
                except Exception:
                    pass
        if self._profile:
            shutil.rmtree(self._profile, ignore_errors=True)
        if self._tmp:
            self._tmp.cleanup()

    async def _read(self) -> None:
        err: Optional[Exception] = None
        try:
            async for raw in self._ws:
                message = json.loads(raw)
                future = self._pending.pop(message.get("id"), None) if "id" in message else None
                if future is not None and not future.done():
                    if "error" in message:
                        future.set_exception(RuntimeError(f"DevTools: {message['error'].get('message')}"))
                    else:
                        future.set_result(message.get("result", {}))
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            err = exc
        finally:
            msg = f"DevTools connection closed: {err}" if err else "DevTools connection closed"
            for future in self._pending.values():
                if not future.done():
                    future.set_exception(RuntimeError(msg))
            self._pending.clear()

    async def _send(self, method: str, params: Optional[dict] = None, session: Optional[str] = None) -> dict:
        msg_id = next(self._ids)
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        self._pending[msg_id] = future
        payload: dict[str, Any] = {"id": msg_id, "method": method, "params": params or {}}
        if session:
            payload["sessionId"] = session
        await self._ws.send(json.dumps(payload))
        return await asyncio.wait_for(future, RENDER_TIMEOUT_S)

    async def render(self, page_html: str) -> RenderResult:
        async with self._slots:
            assert self._tmp is not None
            path = Path(self._tmp.name) / f"slide-{next(self._ids)}.html"
            path.write_text(page_html, encoding="utf-8")
            target = (await self._send("Target.createTarget", {"url": "about:blank"}))["targetId"]
            session = (await self._send("Target.attachToTarget", {"targetId": target, "flatten": True}))["sessionId"]
            try:
                await self._send("Network.enable", {}, session)
                await self._send("Network.setBlockedURLs", {"urls": ["http://*", "https://*", "ws://*", "wss://*"]}, session)
                await self._send("Emulation.setDeviceMetricsOverride",
                                 {"width": SLIDE_W, "height": SLIDE_H, "deviceScaleFactor": PIXEL_RATIO, "mobile": False}, session)
                await self._send("Page.navigate", {"url": path.as_uri()}, session)
                await self._evaluate(
                    "new Promise((resolve, reject) => {"
                    "  const deadline = Date.now() + 15000;"
                    "  const check = () => {"
                    "    if (location.protocol === 'file:' && document.querySelector('.slide') && document.readyState === 'complete') return resolve(true);"
                    "    if (Date.now() > deadline) return reject(new Error('slide document did not commit in time'));"
                    "    setTimeout(check, 25);"
                    "  };"
                    "  check();"
                    "})",
                    session,
                )
                await self._evaluate("document.fonts.ready.then(() => true)", session)
                drawing = await self._evaluate("Promise.resolve(window.slide).then((s) => JSON.stringify(s?.issues ?? []))", session)
                audit = await self._evaluate(AUDIT_JS, session)
                shot = await self._send("Page.captureScreenshot", {
                    "format": "png", "clip": {"x": 0, "y": 0, "width": SLIDE_W, "height": SLIDE_H, "scale": 1},
                }, session)
            finally:
                try:
                    await self._send("Target.closeTarget", {"targetId": target})
                finally:
                    path.unlink(missing_ok=True)
        issues, coverage, anchors, text, html = parse_audit(audit)
        return RenderResult(png=base64.b64decode(shot["data"]), text=text, issues=json.loads(drawing) + issues,
                            coverage=coverage, anchors=anchors, html=html)

    async def _evaluate(self, expression: str, session: str) -> Any:
        result = await self._send("Runtime.evaluate", {"expression": expression, "awaitPromise": True,
                                                       "returnByValue": True}, session)
        if "exceptionDetails" in result:
            raise RuntimeError(f"slide script error: {result['exceptionDetails'].get('text')}")
        return result.get("result", {}).get("value")
