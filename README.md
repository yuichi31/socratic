# Socratic: AI voice tutor

A tutor that teaches by asking. Give it a topic, your notes or your own slides. It asks two or three questions to find out what you already know, builds a lecture that starts there (a professor's plan, then slides drawn for their own content with real diagrams, plots and formulas), and teaches it with you: it explains a little, asks, listens to your answer by voice or in writing, and decides what to do next from what you got wrong.

**You decide how it looks and behaves.** Pick a way of working on the first visit (Seminar, Conversation, Lecture or Drill), then change any part of it in Settings:

| Setting | Choices |
|---|---|
| Layout | slide beside the conversation; one thread with slides inside it; large slides with captions |
| Quizzes | cards in the conversation (after every 1, 2, 3 or 5 slides), a quiz after each chapter, or none; multiple choice, short answers or both |
| Tutor | how much it asks, how many tries before it explains (hints don't count), length of replies, a note about you |
| Voice | spoken or silent, voice, speed, hold Space / hands-free / no microphone, explain slides by itself, move on by itself |
| Tools | outline, notes, automatic notes, sketchpad, drawing on slides, the tutor's marks, diagrams, fact checks, review cards, skill trees, swapped seats, cost. A tool that is off is gone from the screen, the shortcuts and (where it applies) the tutor's own tools |
| Look | light or dark, your ink colour, reading face, text size, less motion |

**Slides are alive.** Move a slider or drag a point and the figure follows; draw the curve you expect before you see it, and the tutor talks about the difference. **What you know** is a map of the ideas in all your topics: flat or in 3D, turned and pulled as you like or frozen, with higher ground where you know more and your skill trees growing on it.

**A goal becomes a tree.** Say what you want to be able to do and get the skills that lead there, drawn from the ground up. A few questions find where you stand; then learn a skill in a short lecture, or show that you have it. Add skills of your own, practise what is fading, and go on past the goal.

**Folders** keep topics and trees together, sorted by hand or, when you ask, for you.

**Swap seats.** Teach an idea to Pip, a pupil who has your old misconception and only knows what you say. Then Pip sits a quiz, and you see what your explanation left out.

**Take a lecture along** as one file that works without a network.

`Ctrl K` (or `?`) lists every action with its shortcut. The original architecture spec is in `docs/project_spec.md`, rules for Claude Code are in `CLAUDE.md`, decisions are in `docs/phase0_notes.md` to `docs/phase11_notes.md` (6 is the redesign: settings, quiz cards, the opening questions; 7 is motion and the QA pass; 8 is live slides and the knowledge map; 9 is skill trees, the pupil and offline lectures; 10 is folders, the 3D map and what trees do now; 11 is the second look, on this branch), the remaining roadmap is in `docs/roadmap.md`, and `docs/test_plan.md` walks through the features.

While you talk (when Auto AI note-taking is enabled), background workers generate diagrams (checked by a vision model and shown inline in chat/Notes as well as pinnable to the whiteboard), fact-check slide claims against the live web, merge structured Markdown + Mermaid study notes plus per-slide bullet points, and summarize sessions so the professor resumes right where you left off.

## Setup and run

```bash
cp .env.example .env             # set GEMINI_API_KEY; one key covers every model, STT, TTS and web search
scripts/start.sh                 # installs what's missing, builds the UI if needed, starts http://127.0.0.1:8000
scripts/start.sh --check         # same, after a live preflight of every model (< US$0.01)
scripts/start.sh --expensive     # the models in .env and the paid key (default: cheap, see "Model profiles")
```

**Model profiles.** Testing costs almost nothing by default. With a free-tier key in `GEMINI_API_KEY_FREE` (a new Google AI Studio project with no billing linked) the app runs in *free* mode: every call uses that key, models without a free tier are swapped for `FREE_FALLBACK_MODEL`, and decks are gentler (2 slides at a time, 5 retries). Without a free key it runs *cheap*: `gemini-3.5-flash-lite` for every text role. `--expensive` uses the models in `.env` and the paid key. The startup log's first line says which mode is on, and Settings shows it; free-tier data is used by Google, and free-tier limits are low.

Manual equivalent (macOS/Linux): `uv sync`, `cd frontend && npm ci && npm run build`, then `uv run python -m backend.api` (requires Python >= 3.10, `uv`, Node 22).

On Windows PowerShell (after `.venv` and `.env` are created):

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
& ".\.venv\Scripts\Activate.ps1"
Push-Location frontend
npm ci
npm run build
Pop-Location
python -m backend.api
```

Open it in Chrome or Edge and either upload PDF/PPTX files (multi-file batches supported; PPTX converts when LibreOffice is installed), or enter a topic (optionally with your notes) press **Start**, answer or skip the questions, and build the lecture (you can start after the first three slides, about a minute; needs Chrome or Edge installed to draw the slides). Without a `GEMINI_API_KEY`, PDF/PPTX upload, per-slide bullet notes + manual mode, the slide annotator, and the whiteboard all work locally while lecture building, live tutor turns and the outline report that the key isn't configured.

**Frontend development:** run `npm run dev` in `frontend/` (http://localhost:5173, which proxies `/api` to :8000) alongside the Python server.

## Checks

```bash
scripts/check_all.sh                               # everything offline (free); --live adds the real-API checks
uv run python scripts/live_check.py                # one cheap real call per model path: run after changing models
uv run pytest -v                                   # backend tests, offline
uv run python evals/run_evals.py --mode mock -v    # structural evals, offline
uv run python evals/mutants.py                     # prove the evals still catch planted bugs
uv run python -m evals.concept_links               # how well the knowledge map recognizes one idea under two names (--live: links found by the model)
cd frontend && npm test && npm run typecheck       # frontend unit tests + types
uv run --with playwright python scripts/ui_smoke.py  # browser smoke test (server running, Chrome installed)
uv run python evals/run_evals.py --mode live       # real Gemini + LLM judge (costs money)
```

### Lecture quality suite

`scripts/deck_eval.py` builds the 15 fixed topics in `evals/deck_topics.json` end to end with the real models, then scores each deck (plan checks, clean slides, fallbacks, coverage; time and cost are reported beside the score). Every change to a prompt or model can be compared before and after.

```bash
uv run python scripts/deck_eval.py --dry-run                       # validate the topics and print the plan (free)
uv run python scripts/deck_eval.py --topics btree-indexes          # build and score some topics (costs money; needs Chrome or Edge)
uv run python scripts/deck_eval.py --concurrency 2                 # all 15 topics, two decks at a time
```

Each run writes `data/deck_eval/<timestamp>/` with `report.md` (table), `report.json` (everything), `index.html` (slide gallery) and the slide PNGs. Not part of the offline checks.

## Layout

| Path | What it is |
|---|---|
| `backend/config.py` | Settings: role-to-model mapping (`teacher_fast`, `assessor_fast`, `qa_vision`, `deep_grader`, `scribe_fast`), thinking levels, timeouts, speech/voice defaults |
| `backend/services.py` | Wires every long-lived dependency (DB, storage, router, STT/TTS) |
| `backend/api/` | FastAPI: `projects.py` (REST upload, batch merge, auto-naming, background `POST /api/projects/generate` + `GET /api/generations/{id}`, `PUT /slides/{idx}/notes`, `PUT /notes/settings`, vector/HTML/SVG/PDF/Markdown export routes), `authoring.py` (per-slide quality record, `POST /api/projects/{id}/slides/{idx}/redo`), `extras.py` (extra slides: `POST /api/projects/{id}/extras`, `GET .../extras/{extra_id}.png|.html`, `DELETE`), `curriculum.py` (outline, checkpoints, exam, misconception resolve), `ws.py` (session WebSocket), `app.py` (factory) |
| `backend/voice/` | `session.py` (STT → teacher → cadence-aware per-sentence TTS, barge-in, auto-narration, professor Auto-flip, `slide_index`-aware Scribe dispatch/pause, slide annotations), `timeline.py` (what was heard), `protocol.py` (WS contract including `preferences`) |
| `backend/speech/` | `STTProvider` / `TTSProvider`, Gemini adapters, `cadence.py` (male/female voice catalog + delivery style cues) |
| `backend/curriculum/` | Outline, calibration, per-subtopic scoring, mastery & per-slide bullet rules (`progress.py`, `syllabus.py`), checkpoints, one-question quick checks for the conversation, recap quizzes at breakpoints (MCQ + open-ended), final exam, grading (`service.py` is the entry point) |
| `backend/curriculum/review.py`, `spaced.py`, `anki.py` | Spaced-repetition review cards: built from slide checks and graded misses (`review.py`), SM-2 style scheduling (`spaced.py`, pure), Anki TSV export (`anki.py`). The API is `backend/api/review.py` |
| `backend/curriculum/intake.py` | The opening questions before a lecture is built, and the plan they lead to (`POST /api/intake`) |
| `backend/agents/style.py` | The student's tutor settings (`TutorStyle`) as prompt lines and switched-off tools |
| `backend/agents/teacher.py` | `TeacherAgent`: streams one turn (assessment phase, then reply phase + live `annotate_slide` & `go_to_slide` events) |
| `backend/agents/policy.py` | Anti-loop circuit breaker and mode switching (pure rules, no I/O) |
| `backend/agents/context.py` | Professor persona ("on my slide"), system prompt, current-turn message, whiteboard attachment rule |
| `backend/agents/sentences.py`, `directives.py`, `tools.py` | Sentence splitting for TTS; compact directive texts; sync (`SYNC_TOOLS` incl. `go_to_slide`) and async (`ASYNC_TOOLS`) tool execution |
| `backend/llm/` | Canonical schemas, `ModelRouter` (routing, thinking level, timeouts, retries, telemetry), providers (Gemini, Mock), history trimming |
| `backend/telemetry/` | Cost and latency: `tag()` scopes, dated price table, `UsageRecorder` (`model_calls`, `turn_metrics`), metered STT/TTS |
| `backend/jobs/` | `JobRegistry`: dispatches async tools and runs registered handlers as background tasks for live sessions |
| `backend/workers/` | Workers: `visual.py` (`draw_diagram`), `extra_slide.py` (`make_slide`: an extra slide after a deck slide), `factcheck.py` (grounded fact-check), `scribe.py` (Markdown + Mermaid + per-slide bullet notes unless `manual` mode + gitignored `notes.md` sync, session summary), `prompts.py` |
| `backend/state/`, `db/`, `storage/`, `ingestion/` | Two-tier state (`ProjectState` + readiness summary + `slide_notes` / `notes_mode`), tables, storage, PDF/PPTX ingestion + `SlideStore` (slide text, PNG, teaching notes) |
| `backend/authoring/` | Lecture building: `plan.py` + `plan_prompts.py` (the professor's plan: outline, then chapters in parallel; length presets), `spec.py` (what a slide is made of, word budgets), `slide_guide.py` + `author.py` (the author's instructions, one spec per slide, vision review), `slide_build.py` (one slide: write, draw, check, repair), `engine/` (the slide engine, built from `frontend/src/slides`), `render.py` + `audit.py` (headless Chrome), `compute.py` (numbers by code execution, for lectures without formulas), `export.py`, `persist.py`, `pipeline.py`, `quality.py` (per-slide quality record), `tracker.py` (background generation status), `extras.py` + `extra_slides.py` |
| `backend/knowledge/` | The knowledge map: `names.py` (same concept, other name), `graph.py` (the map, and what it tells the tutor and planner), `linker.py` (links found by a model), `store.py`, `service.py`; served by `api/knowledge.py` |
| `backend/skills/` | Skill trees: `tree.py` (what makes a plan sound), `standing.py` (what the student has of it), `placement.py` (which question to ask next), `practice.py` (which skills to ask about), `planner.py` (the model calls), `store.py`, `service.py`; served by `api/skills.py` |
| `backend/library/` | Folders: `folders.py` (store), `sorter.py` (the model's proposal); served by `api/folders.py` |
| `backend/agents/pupil.py` | The pupil the student teaches, and its quiz |
| `backend/authoring/offline.py`, `frontend/src/offline/` | A lecture as one file: the data, and the player it is put into |
| `frontend/src/slides/`, `frontend/src/map/`, `frontend/src/tree/` | The slide engine (lesson and server); the knowledge map (`land.ts` lays it out, `view.ts` is the lens, `paint.ts` the flat map and the names, `garden.ts` the map in the room, `scene.ts` what moves it); the skill tree (`grow.ts` lays out the drawing, `grove.ts` the hill, `hill.ts` hands it to the room, `scene.ts` is its camera) |
| `frontend/src/world/` | The room behind the whole app, one WebGL2 canvas: who stands where and the camera (`scene.ts`), one picture of it (`room.ts`, `shaders.ts`), the sculptures (`forms.ts`, `surface.ts`) and the stone round them (`boulder.ts`, `block.ts`), what breaks off (`carving.ts`), terraces and plinths (`mason.ts`), the sums in a worker (`works.ts`, `maker.ts`); screens use `World.tsx`. Table of files in `docs/phase13_notes.md`. The six figures are by [Poly Haven](https://polyhaven.com), [CC0](https://polyhaven.com/license): Marble Bust 01, Lion Head, Horse Statue 01, Concrete Cat Statue, Bull Head, Rubber Duck Toy. To add one: `scripts/prepare_figures.py`, a line in `shapes.ts`, `scripts/draw_shapes.py` |
| `frontend/src/settings/` | `schema.ts` (every setting, the four presets, cleaning, what the server is told; pure), `look.ts` (what a look is, the ready-made ones, how it reaches the page), `SettingsContext.tsx`, `SettingsSheet.tsx`, `LookSettings.tsx`, `LayoutSketch.tsx` |
| `frontend/src/home/` | The prompt (`Home`), your topics as sculptures or files (`Shelf`, `files.tsx`) or as a list (`Contents`), choosing the statue, stone and colour (`MakeYours`), who stands in the room (`parts.ts`), what to go on with (`next.ts`), the opening questions, the first time with how you like to learn (`WayPicker`), and the wait for slides (`Intake`, `useLectureBuild.ts`) |
| `frontend/src/study/` | A lesson. `StudyView` wires it together; `Stage` (slide), `SlideStrip` (all of them), `Thread` / `Caption` (conversation), `refs.ts` (3a, 3b in the margin, a setting), `known.ts` (how much is known), `Composer`, `QuizCard` + `useQuickChecks.ts` + `quickChecks.ts` (when to ask), `useRecapGate.ts` (chapter quizzes), `StudyHeader`, `SlideMenu`, `commands.ts` (every action: palette and shortcuts), `useDrawing.ts`, `OutlinePanel`, `NotesPanel`, `WrapUp` |
| `frontend/src/session/` | `useTutorSession.ts` (WS, Hold-to-Talk & VAD, speed, auto-advance, annotations, inline diagrams), `useProject.ts`, `transcript.ts` (the thread, the open question, outcomes), `jobs.ts` |
| `frontend/src/text/`, `ui/`, `styles/` | Tutor text with maths and code (`RichText`, `segments.ts`); small accessible controls, `motion.ts` (screen changes, leaving, gliding scroll), `glide.ts` (the highlight that follows), the signal behind the open question (`Marker`), the path in the bar (`Crumbs`), the status bar and its keys (`StatusBar`); CSS by area, all colours, type and timings in `styles/tokens.css`, all animation in `styles/motion.css` |
| `frontend/src/audio/` | `player.ts` (gapless PCM + WSOLA `timeStretch.ts`, instant stop, HFP/A2DP recovery), `playbackClock.ts`, `recorder.ts` (`Space` Hold-to-Talk), `mic.ts` (VAD), `wav.ts` |
| `frontend/src/components/` | `SlideAnnotator` (professor SVG overlay + student ink/shapes/laser), `WhiteboardDrawer`/`WhiteboardCanvas`, `InlineDiagramCard`, `ReviewSession`, `SessionMeters`, `Icons`, and `assignment/` (`AssignmentPanel`, one widget per item kind in `ItemWidgets.tsx`, drafts → submission in `draft.ts`) |
| `frontend/src/whiteboard/diagrams.ts` | Renders tutor diagrams (Mermaid → Excalidraw shapes, SVG → data URL image) and PNG snapshots for `qa_vision` |
| `frontend/demo/` | The same UI with recorded lessons instead of a server (`npm run build:demo` → `dist-demo/`); see its README |
| `evals/` | 7 fixtures (mock structural + live rubric), harness, judge, mutation check |
| `scripts/` | `start.sh`, `check_all.sh`, `live_check.py` (real-API preflight), `live_session.py` (plays one real lesson and records it; costs a few cents or free quota), `ui_smoke.py` (browser smoke test), `deck_eval.py` (lecture quality suite: 15 fixed topics built with the real models and scored; see below) |
| `.github/workflows/ci.yml` | Offline checks on every push |

## Adding things

- **An LLM provider** (OpenAI, Anthropic, ...): subclass `BaseLLMProvider` in `backend/llm/providers/` and implement `generate` and `stream`. Keep every part's `provider_metadata` round-tripping. Register it in `ModelRouter._provider` and add translation tests like `tests/test_gemini_provider.py`.
- **A speech vendor**: implement `STTProvider` and/or `TTSProvider` in `backend/speech/<vendor>.py` (TTS yields s16le mono `AudioChunk`s), add a branch in `backend/speech/factory.py`, and test it like `tests/test_speech.py`.
- **A tool**: add an argument model and description in `backend/agents/tools.py`, and put the name in `SYNC_TOOLS` or `ASYNC_TOOLS`. Async tools must only dispatch; sync UI-visible events (like `annotate_slide`) emit via event objects handled in `VoiceSession.produce()`.
- **An assignment item kind**: add it to `ItemKind` and the validator in `backend/curriculum/models.py`, grade it in `grading.py`, describe it in the generation prompt and schema, and add a widget to `WIDGETS` in `frontend/src/components/assignment/ItemWidgets.tsx` (plus `isAnswered` / `buildSubmission` in `draft.ts`).
- **A change to a project's progress**: write it as a function on `ProjectState` in `backend/curriculum/progress.py` and apply it with `StateManager.update_project`, never `save_project` on a copy you've held a while.
- **A setting**: add it to `Settings` and `DEFAULTS` in `frontend/src/settings/schema.ts`, clean it in `sanitize`, give it a row in `SettingsSheet.tsx`, and respect it where it matters (tools in `study/commands.ts`). If the tutor must know, map it in `serverPreferences` and add it to `TutorStyle` (`backend/state/models.py`) and `backend/agents/style.py`.
- **A tutor rule**: change `backend/agents/policy.py`, plus its directive in `directives.py` if it needs one, and test it in `tests/test_teacher.py`.
- **A WebSocket message**: add it to `backend/voice/protocol.py` (and `CLIENT_TYPES` / `SERVER_TYPES`), mirror it in `frontend/src/protocol.ts`, and handle it in `backend/api/ws.py` and `useTutorSession.ts`. `tests/test_protocol_sync.py` fails until both sides match.
- **A background worker**: write `async def handler(job, ctx) -> dict` in `backend/workers/` (return `{"summary": ...}`; that is what the Teacher hears), register it in `backend/workers/__init__.py`, and dispatch it with `services.jobs.dispatch(session, kind, payload)` or from an async tool. Pass `announce=False` for jobs the Teacher shouldn't hear about. Give its model calls a `purpose=` for telemetry.
- **A model price**: add the model with its effective date to `PRICES` in `backend/telemetry/pricing.py` (prices change; keep old entries).
- **A figure kind for slides**: its fields in `backend/authoring/spec.py` and `frontend/src/slides/types.ts`, its drawing in `frontend/src/slides/figures/`, a line in `slide_guide.py`, an example in `tests/fixtures/slides.json`; then `npm run build:slides`.
- **An eval fixture**: copy an `evals/fixtures/fN_*.py`, add it to `ALL_FIXTURES`, and add a mutant in `evals/mutants.py` that your fixture catches.
