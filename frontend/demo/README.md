# The hosted demo

`npm run build:demo` builds the real frontend with this folder standing in for the server, so the whole UI can be
opened from a link: no Python, no key. It is for looking at the app, not for testing the tutor.

* `data/`, `slides/`: five lectures the app built with free Gemini models, explanations, one conversation, quiz cards and
  the links on the knowledge map, all recorded from the running app. The scores, notes and progress are made up.
* `server.ts`: answers the app's `/api` requests and its WebSocket from that data. Changes last until a reload.
* `brain.ts`: replies to anything typed, live, when the page is hosted on claude.ai and the viewer allows it to ask
  Claude (`claude.use("sample")`). Elsewhere it replays the recorded answers and says so.
* `trees.ts`, `data/trees.json`: a skill tree. Its skills, questions and progress are written by hand, not by
  the app's model. A tree for a goal you type is planned live by Claude, or not at all where that isn't possible.
* Pip, the pupil, answers live too. Its fallback talk (`pupil` in `data/lessons.json`, bond prices only) is written.
* Slides are drawn live from `data/specs.json`; the pictures in `slides/` are for the lists.
* `assetUrl.ts`: points slide pictures at `slides/`.

What it can't do: speak, listen, draw new lectures, look at sketches, or download files.
