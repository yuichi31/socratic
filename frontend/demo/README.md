# The hosted demo

`npm run build:demo` builds the real frontend with this folder standing in for the server, so the whole UI can be
opened from a link: no Python, no key. It is for looking at the app, not for testing the tutor.

* `data/`, `slides/`: two lectures the app built and taught with real Gemini models, recorded with
  `scripts/live_session.py`. Explanations, quiz cards and their grades are replayed as they were.
* `server.ts`: answers the app's `/api` requests and its WebSocket from that data. Changes last until a reload.
* `brain.ts`: replies to anything typed, live, when the page is hosted on claude.ai and the viewer allows it to ask
  Claude (`claude.use("sample")`). Elsewhere it replays the recorded answers and says so.
* `assetUrl.ts`: points slide pictures at `slides/`.

What it can't do: speak, listen, draw new lectures, look at sketches, or download files.
