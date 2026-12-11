# Socratic: AI voice tutor

A voice-first Socratic seminar studio that teaches from your own slide decks or builds new lectures from a topic or your notes: a professor's plan first (why it matters, what you must already know, measurable objectives, chapters with their misconceptions), then every slide written for its own content with real diagrams, plots and formulas, rendered in a browser, checked and repaired. You talk through slides via Hold-to-Talk (`Space`) or hands-free VAD with instant interruption/barge-in, enable **professor-led Auto-flip** (`L`) so the tutor paces smoothly through slides (`go_to_slide` or end-of-turn advance), adjust playback speed (`0.75×`–`2.0×`) cleanly, exchange Zoom-style live slide annotations (professor highlights/arrows/circles + student pen/shape/laser ink), jot or edit **per-slide point-form notes** directly below each slide, and toggle **Auto AI / Manual** note-taking (`notes_mode`) to pause automatic Scribe LLM calls whenever you want full manual control. Every chapter tracks per-subtopic mastery on an interactive heatmap alongside an Exam Readiness gauge, Misconceptions Ledger, graded checkpoints, and a final spoken teach-back exam. The original architecture spec is in `docs/project_spec.md`, rules for Claude Code are in `CLAUDE.md`, phase decisions live in `docs/phase0_notes.md`–`docs/phase4_notes.md` `docs/phase4b_notes.md` (lecture authoring) and `docs/phase5_notes.md` (v2: numbers by code, quality log and Redo, lecture opens in about a minute, extra slides mid-session, review cards with Anki export, quality suite), the remaining roadmap is scoped in `docs/roadmap.md`, and `docs/test_plan.md` walks through every feature.

While you talk (when Auto AI note-taking is enabled), background workers generate diagrams (checked by a vision model and shown inline in chat/Notes as well as pinnable to the whiteboard), fact-check slide claims against the live web, merge structured Markdown + Mermaid study notes plus per-slide bullet points, and summarize sessions so the professor resumes right where you left off.

## Setup and run

```bash
cp .env.example .env             # set GEMINI_API_KEY; one key covers every model, STT, TTS and web search
scripts/start.sh                 # installs what's missing, builds the UI if needed, starts http://127.0.0.1:8000
scripts/start.sh --check         # same, after a live preflight of every model (< US$0.01)
scripts/start.sh --expensive     # the models in .env and the paid key (default: cheap, see "Model profiles")
```

**Model profiles.** Testing costs almost nothing by default. With a free-tier key in `GEMINI_API_KEY_FREE` (a new Google AI Studio project with no billing linked) the app runs in *free* mode: every call uses that key, models without a free tier are swapped for `FREE_FALLBACK_MODEL`, and decks are gentler (2 slides at a time, 5 retries). Without a free key it runs *cheap*: `gemini-3.5-flash-lite` for every text role. `--expensive` uses the models in `.env` and the paid key. The startup log's first line and the header pill say which mode is on; free-tier data is used by Google, and free-tier limits are low.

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

Open it in Chrome or Edge and either upload PDF/PPTX files (multi-file batches supported; PPTX converts when LibreOffice is installed), or enter a topic (optionally with your notes) and **Build lecture** (3–6 minutes; needs Chrome or Edge installed to draw the slides). Without a `GEMINI_API_KEY`, PDF/PPTX upload, per-slide bullet notes + manual mode, the slide annotator, and the whiteboard all work locally while lecture building, live tutor turns and the outline report that the key isn't configured.

**Frontend development:** run `npm run dev` in `frontend/` (http://localhost:5173, which proxies `/api` to :8000) alongside the Python server.

## Checks

```bash
scripts/check_all.sh                               # everything offline (free); --live adds the real-API checks
uv run python scripts/live_check.py                # one cheap real call per model path: run after changing models
uv run pytest -v                                   # backend tests, offline
uv run python evals/run_evals.py --mode mock -v    # structural evals, offline
uv run python evals/mutants.py                     # prove the evals still catch planted bugs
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
| `backend/curriculum/` | Outline, calibration, per-subtopic scoring, mastery & per-slide bullet rules (`progress.py`, `syllabus.py`), checkpoints, recap quizzes at breakpoints (MCQ + open-ended), final exam, grading (`service.py` is the entry point) |
| `backend/curriculum/review.py`, `spaced.py`, `anki.py` | Spaced-repetition review cards: built from slide checks and graded misses (`review.py`), SM-2 style scheduling (`spaced.py`, pure), Anki TSV export (`anki.py`). The API is `backend/api/review.py` |
| `backend/agents/teacher.py` | `TeacherAgent`: streams one turn (assessment phase, then reply phase + live `annotate_slide` & `go_to_slide` events) |
| `backend/agents/policy.py` | Anti-loop circuit breaker and mode switching (pure rules, no I/O) |
| `backend/agents/context.py` | Professor persona ("on my slide"), system prompt, current-turn message, whiteboard attachment rule |
| `backend/agents/sentences.py`, `directives.py`, `tools.py` | Sentence splitting for TTS; compact directive texts; sync (`SYNC_TOOLS` incl. `go_to_slide`) and async (`ASYNC_TOOLS`) tool execution |
| `backend/llm/` | Canonical schemas, `ModelRouter` (routing, thinking level, timeouts, retries, telemetry), providers (Gemini, Mock), history trimming |
| `backend/telemetry/` | Cost and latency: `tag()` scopes, dated price table, `UsageRecorder` (`model_calls`, `turn_metrics`), metered STT/TTS |
| `backend/jobs/` | `JobRegistry`: dispatches async tools and runs registered handlers as background tasks for live sessions |
| `backend/workers/` | Workers: `visual.py` (`draw_diagram`), `extra_slide.py` (`make_slide`: an extra slide after a deck slide), `factcheck.py` (grounded fact-check), `scribe.py` (Markdown + Mermaid + per-slide bullet notes unless `manual` mode + gitignored `notes.md` sync, session summary), `prompts.py` |
| `backend/state/`, `db/`, `storage/`, `ingestion/` | Two-tier state (`ProjectState` + readiness summary + `slide_notes` / `notes_mode`), tables, storage, PDF/PPTX ingestion + `SlideStore` (slide text, PNG, teaching notes) |
| `backend/authoring/` | Lecture building: `plan.py` + `plan_prompts.py` (the professor's plan: outline, then chapters in parallel; length presets), `author.py` (per-slide HTML/SVG/MathML, vision review, repair), `design.py` (tokens only, no layouts; sanitizer), `render.py` (headless Chrome/Edge over DevTools), `audit.py` (in-page layout audit), `slide_build.py` (one slide: author, render and audit, review, one repair, at most one fresh composition), `pipeline.py` (build a deck, rebuild one slide, brief, chapters, teaching notes), `persist.py` (save a deck or one slide, the saved plan, quality rows), `quality.py` (per-slide quality record and deck summary), `export.py` (offline vector HTML deck, standalone SVG diagrams, gitignored `notes.md` sync), `tracker.py` (background generation status), `extras.py` (planning one extra slide: a plan from an upload, the planner's rules, insertion after its parent), `extra_slides.py` (build, store and record one extra slide) |
| `frontend/src/session/` | `useTutorSession.ts` (WS, Hold-to-Talk & VAD, speed, Auto-flip countdown, annotations, inline diagrams), `useProject.ts`, `transcript.ts`, `jobs.ts` |
| `frontend/src/audio/` | `player.ts` (gapless PCM + WSOLA `timeStretch.ts`, instant stop, HFP/A2DP recovery), `playbackClock.ts`, `recorder.ts` (`Space` Hold-to-Talk), `mic.ts` (VAD), `wav.ts` |
| `frontend/src/components/` | `ProjectPicker` (chat-app home + omnibox), `Sidebar`, `StudyView`, `SlideViewer` (+ **Export** menu), `SlideNotesBar` (per-slide bullet notes + Auto AI/Manual switcher), `SlideAnnotator` (professor SVG overlay + student ink/shapes/laser), `TranscriptPanel`, `InlineDiagramCard`, `CoursePanel` (course brief, readiness ring, mastery heatmap, misconceptions ledger), `NotesPanel` (+ **Download .md**), `SessionMeters`, `Composer`, `WhiteboardDrawer`/`WhiteboardCanvas`, `Icons` |
| `frontend/src/whiteboard/diagrams.ts` | Renders tutor diagrams (Mermaid → Excalidraw shapes, SVG → data URL image) and PNG snapshots for `qa_vision` |
| `frontend/src/components/assignment/` | `AssignmentPanel`, one widget per item kind (`ItemWidgets.tsx`), drafts → submission (`draft.ts`) |
| `evals/` | 7 fixtures (mock structural + live rubric), harness, judge, mutation check |
| `scripts/` | `start.sh`, `check_all.sh`, `live_check.py` (real-API preflight), `ui_smoke.py` (browser smoke test), `deck_eval.py` (lecture quality suite: 15 fixed topics built with the real models and scored; see below) |
| `.github/workflows/ci.yml` | Offline checks on every push |

## Adding things

- **An LLM provider** (OpenAI, Anthropic, ...): subclass `BaseLLMProvider` in `backend/llm/providers/` and implement `generate` and `stream`. Keep every part's `provider_metadata` round-tripping. Register it in `ModelRouter._provider` and add translation tests like `tests/test_gemini_provider.py`.
- **A speech vendor**: implement `STTProvider` and/or `TTSProvider` in `backend/speech/<vendor>.py` (TTS yields s16le mono `AudioChunk`s), add a branch in `backend/speech/factory.py`, and test it like `tests/test_speech.py`.
- **A tool**: add an argument model and description in `backend/agents/tools.py`, and put the name in `SYNC_TOOLS` or `ASYNC_TOOLS`. Async tools must only dispatch; sync UI-visible events (like `annotate_slide`) emit via event objects handled in `VoiceSession.produce()`.
- **An assignment item kind**: add it to `ItemKind` and the validator in `backend/curriculum/models.py`, grade it in `grading.py`, describe it in the generation prompt and schema, and add a widget to `WIDGETS` in `frontend/src/components/assignment/ItemWidgets.tsx` (plus `isAnswered` / `buildSubmission` in `draft.ts`).
- **A change to a project's progress**: write it as a function on `ProjectState` in `backend/curriculum/progress.py` and apply it with `StateManager.update_project`, never `save_project` on a copy you've held a while.
- **A tutor rule**: change `backend/agents/policy.py`, plus its directive in `directives.py` if it needs one, and test it in `tests/test_teacher.py`.
- **A WebSocket message**: add it to `backend/voice/protocol.py` (and `CLIENT_TYPES` / `SERVER_TYPES`), mirror it in `frontend/src/protocol.ts`, and handle it in `backend/api/ws.py` and `useTutorSession.ts`. `tests/test_protocol_sync.py` fails until both sides match.
- **A background worker**: write `async def handler(job, ctx) -> dict` in `backend/workers/` (return `{"summary": ...}`; that is what the Teacher hears), register it in `backend/workers/__init__.py`, and dispatch it with `services.jobs.dispatch(session, kind, payload)` or from an async tool. Pass `announce=False` for jobs the Teacher shouldn't hear about. Give its model calls a `purpose=` for telemetry.
- **A model price**: add the model with its effective date to `PRICES` in `backend/telemetry/pricing.py` (prices change; keep old entries).
- **An eval fixture**: copy an `evals/fixtures/fN_*.py`, add it to `ALL_FIXTURES`, and add a mutant in `evals/mutants.py` that your fixture catches.
