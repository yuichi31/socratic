# The hosted demo

`npm run build:demo` builds the real frontend with this folder standing in for the server, so the whole UI can be
opened from a link: no Python, no key. It is for looking at the app, not for testing the tutor.

* `data/`, `slides/`: five lectures the app built with free Gemini models, explanations, one conversation, quiz cards and
  the links on the knowledge map, all recorded from the running app. The scores, notes and progress are made up, and their
  dates move along with today. `backpropagation.json` is a sixth lecture, written by Claude for this demo in the app's own
  slide format; it is what **Learn it** brings up for that skill.
* `server.ts`: answers the app's `/api` requests and its WebSocket from that data. `store.ts` keeps what you did in this
  browser; **Start over**, in the corner of the first page, forgets it.
* `author.ts`: writes a lecture on any other topic, live: a plan, then the slides, two to a request and four requests at a
  time, with the slide-writing rules the app gives its own author (read straight from `backend/authoring/slide_guide.py`).
  Each slide is drawn out of sight first, and one with a mistake goes back once.
* `brain.ts`: replies to anything typed, live, when the page is hosted on claude.ai and the viewer allows it to ask
  Claude (`claude.use("sample")`). Elsewhere it replays the recorded answers and says so.
* `trees.ts`, `data/trees.json`: skill trees, with the rules of `backend/skills`. The first one's skills, questions and
  progress are written by hand. A tree for a goal you type, a skill you add and the way past a goal are planned live by
  Claude, or not at all where that isn't possible.
* `folders.ts`: folders, with the rules of `backend/library`.
* Pip, the pupil, answers live too. Its fallback talk (`pupil` in `data/lessons.json`, bond prices only) is written.
* Slides are drawn live from their specs; the pictures in `slides/` are for the lists. `made.ts` makes a card for a lecture
  that has none, and `assetUrl.ts` points at one or the other.

What it can't do: speak, listen, open your own slides, look at sketches, write end-of-chapter quizzes, or give out files.
