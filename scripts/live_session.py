"""Drive one real study session against a running server and record every message.

  uv run python -m backend.api                                     # terminal 1
  uv run python scripts/live_session.py --project <id> --out run.json   # terminal 2 (costs model calls)

It behaves like the browser: sets preferences, has a slide explained, answers wrongly on purpose, asks for a
hint, answers properly, gets a quick check in the conversation, answers it, and talks the mistake through.
Use it to check the whole loop after changing the turn pipeline, and to see what the tutor actually says.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import urllib.request
from pathlib import Path

import websockets

TURN_TIMEOUT_S = 90


def post(base: str, path: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(base + path, method="POST", data=json.dumps(body or {}).encode(),
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=TURN_TIMEOUT_S) as response:
        return json.loads(response.read())


class Recorder:
    def __init__(self, ws) -> None:
        self.ws, self.log, self.started = ws, [], time.perf_counter()

    async def send(self, message: dict) -> None:
        self.log.append({"t": self._now(), "dir": "out", "msg": message})
        await self.ws.send(json.dumps(message))

    def _now(self) -> float:
        return round(time.perf_counter() - self.started, 3)

    async def until_turn_ends(self, label: str) -> dict:
        """Collect messages up to the end of the turn (and its stats); return a summary."""
        said, audio, began, first = [], 0, self._now(), None
        while True:
            message = json.loads(await asyncio.wait_for(self.ws.recv(), TURN_TIMEOUT_S))
            self.log.append({"t": self._now(), "dir": "in", "msg": message})
            kind = message["type"]
            if kind == "sentence":
                first = first or round(self._now() - began, 2)
                said.append(message["text"])
            elif kind == "audio":
                audio += 1
            elif kind == "error":
                print(f"  ! {message['message']}")
                if message.get("turn_id"):
                    return {"failed": True}
            elif kind == "turn_end":
                print(f"\n[{label}] first words after {first}s, {audio} audio chunks, mode {message['mode']}, "
                      f"judged {message.get('assessment')}, tools {message['tool_calls']}\n  " + "\n  ".join(said))
                return {**message, "text": " ".join(said)}


async def run(args) -> int:
    base = f"http://{args.host}"
    failures = 0
    async with websockets.connect(f"ws://{args.host}/api/session?project_id={args.project}", max_size=None) as ws:
        rec = Recorder(ws)
        rec.log.append({"t": 0, "dir": "in", "msg": json.loads(await ws.recv())})
        await rec.send({"type": "preferences", "speak": args.speak, "recaps": False, "style": {
            "questioning": args.questioning, "patience": 3, "length": "normal", "about": args.about}})
        await rec.send({"type": "slide", "index": args.slide, "narrate": False})
        steps = [
            ("explain slide", {"type": "slide", "index": args.slide, "narrate": True}),
            ("wrong answer", {"type": "text", "text": args.wrong}),
            ("hint", {"type": "help", "kind": "hint"}),
            ("right answer", {"type": "text", "text": args.right}),
        ]
        for label, message in steps:
            await rec.send(message)
            result = await rec.until_turn_ends(label)
            failures += bool(result.get("failed"))
        path = f"/api/projects/{args.project}"
        began = time.perf_counter()
        check = post(base, f"{path}/quick-check?slide={args.slide}&since={args.slide}&kind=mcq&fresh=true")
        print(f"\n[quick check] written in {time.perf_counter() - began:.1f}s\n  {json.dumps(check['items'][0], ensure_ascii=False)}")
        rec.log.append({"t": rec._now(), "dir": "rest", "msg": {"check": check}})
        graded = post(base, f"{path}/assignments/{check['assignment_id']}/submit", {"answers": {check["items"][0]["id"]: {"choice": 0}}})
        print(f"  chose A: {graded['grades'][0]['verdict']}, {graded['grades'][0]['feedback']}")
        rec.log.append({"t": rec._now(), "dir": "rest", "msg": {"graded": graded}})
        await rec.send({"type": "debrief", "assignment_id": check["assignment_id"]})
        failures += bool((await rec.until_turn_ends("talk it through")).get("failed"))
        args.out.write_text(json.dumps(rec.log, ensure_ascii=False))
        print(f"\nrecorded {len(rec.log)} messages to {args.out}")
    return 1 if failures else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1:8000")
    parser.add_argument("--project", required=True)
    parser.add_argument("--slide", type=int, default=0, help="0-based slide to work on")
    parser.add_argument("--questioning", choices=["explain", "balanced", "ask"], default="ask")
    parser.add_argument("--about", default="")
    parser.add_argument("--wrong", default="I'm not sure, I think everything has to be recomputed.")
    parser.add_argument("--right", default="Nothing changes for the earlier tokens, because they can't see the new one.")
    parser.add_argument("--speak", action="store_true", help="have replies spoken too (costs speech)")
    parser.add_argument("--out", type=Path, default=Path("data/live_session.json"))
    return asyncio.run(run(parser.parse_args()))


if __name__ == "__main__":
    sys.exit(main())
