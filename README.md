# Socratic: AI voice tutor

A voice-first Socratic tutor that teaches from your own slide decks. You talk through the slides, interrupt it whenever you like, and sketch on a whiteboard it can critique. Each chapter ends with a graded checkpoint the tutor then debriefs, and the deck ends with a final exam that includes a spoken teach-back. The spec is in `docs/project_spec.md`, rules for Claude Code are in `CLAUDE.md`, the decisions per phase are in `docs/phase0_notes.md` to `docs/phase3_notes.md`, the plan is in `docs/roadmap.md`, and `docs/test_plan.md` walks through every feature.

While you talk, background workers draw diagrams onto the whiteboard (checked by a vision model first), fact-check slide claims against the live web, take study notes, and write a summary the tutor reads at the start of your next session. A stats badge shows what the session has cost and how fast the tutor answered.

## Setup and run

```bash
cp .env.example .env             # set GEMINI_API_KEY; one key covers every model, STT, TTS and web search
scripts/start.sh                 # installs what's missing, builds the UI if needed, starts http://127.0.0.1:8000
scripts/start.sh --check         # same, after a live preflight of every model (< US$0.01)
```

Manual equivalent: `uv sync`, `cd frontend && npm install && npm run build`, then `uv run python -m backend.api`. Needs Python >= 3.10, `uv` and Node 22.

Open it in Chrome or Edge and upload a PDF. PPTX also works if LibreOffice is installed. Turn the mic on and talk; speaking over the tutor interrupts it. Headphones work best, so the tutor's voice isn't picked up as yours. Without a key, upload, slides and the whiteboard still work, and the tutor reports that it isn't configured.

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

## Layout

| Path | What it is |
|---|---|
| `backend/config.py` | Settings: role-to-model mapping (`teacher_fast`, `assessor_fast`, `qa_vision`, `deep_grader`, `scribe_fast`), thinking levels, timeouts, speech models |
| `backend/services.py` | Wires every long-lived dependency (DB, storage, router, STT/TTS) |
| `backend/api/` | FastAPI: `projects.py` (REST), `ws.py` (session WebSocket), `app.py` (factory) |
| `backend/voice/` | `session.py` (STT → teacher → per-sentence TTS, barge-in), `timeline.py` (what was heard), `protocol.py` (WS contract) |
| `backend/speech/` | `STTProvider` / `TTSProvider` and the Gemini adapters |
| `backend/curriculum/` | Outline, calibration, checkpoints, final exam, grading (`service.py` is the entry point, `progress.py` the rules) |
| `backend/agents/teacher.py` | `TeacherAgent`: streams one turn (assessment phase, then reply phase) |
| `backend/agents/policy.py` | Anti-loop circuit breaker and mode switching (pure rules, no I/O) |
| `backend/agents/context.py` | System prompt, current-turn message, whiteboard attachment rule |
| `backend/agents/sentences.py`, `directives.py`, `tools.py` | Sentence splitting for TTS; directive texts; tool schemas and execution |
| `backend/llm/` | Canonical schemas, `ModelRouter` (routing, thinking level, timeouts, retries, telemetry), providers (Gemini, Mock), history trimming |
| `backend/telemetry/` | Cost and latency: `tag()` scopes, dated price table, `UsageRecorder` (`model_calls`, `turn_metrics`), metered STT/TTS |
| `backend/jobs/` | `JobRegistry`: dispatches async tools and runs registered handlers as background tasks for live sessions |
| `backend/workers/` | Phase 3 workers: `visual.py` (draw_diagram), `factcheck.py` (grounded fact-check), `scribe.py` (notes, session summary), `prompts.py` |
| `backend/state/`, `db/`, `storage/`, `ingestion/` | Two-tier state, tables, assets, PDF/PPTX ingestion + `SlideStore` |
| `frontend/src/session/useTutorSession.ts` | WebSocket, playback, mic and transcript for one session (barge-in lives here) |
| `frontend/src/audio/` | `player.ts` (gapless PCM, instant stop), `playbackClock.ts` (ms played), `mic.ts` (VAD), `wav.ts` |
| `frontend/src/components/` | `StudyView`, `SlideViewer`, `TranscriptPanel`, `CoursePanel`, `NotesPanel`, `SessionMeters` (job chips, stats), `Composer`, `WhiteboardDrawer` / `WhiteboardCanvas`, `ProjectPicker` |
| `frontend/src/whiteboard/diagrams.ts` | Renders tutor diagrams (Mermaid → Excalidraw shapes, SVG → image) and the PNG for the vision check |
| `frontend/src/session/jobs.ts` | Background job status chips |
| `frontend/src/components/assignment/` | `AssignmentPanel`, one widget per item kind (`ItemWidgets.tsx`), drafts → submission (`draft.ts`) |
| `evals/` | 7 fixtures (mock structural + live rubric), harness, judge, mutation check |
| `scripts/` | `start.sh`, `check_all.sh`, `live_check.py` (real-API preflight), `ui_smoke.py` (browser smoke test) |
| `.github/workflows/ci.yml` | Offline checks on every push |

## Adding things

- **An LLM provider** (OpenAI, Anthropic, ...): subclass `BaseLLMProvider` in `backend/llm/providers/` and implement `generate` and `stream`. Keep every part's `provider_metadata` round-tripping. Register it in `ModelRouter._provider` and add translation tests like `tests/test_gemini_provider.py`.
- **A speech vendor**: implement `STTProvider` and/or `TTSProvider` in `backend/speech/<vendor>.py` (TTS yields s16le mono `AudioChunk`s), add a branch in `backend/speech/factory.py`, and test it like `tests/test_speech.py`.
- **A tool**: add an argument model and description in `backend/agents/tools.py`, and put the name in `SYNC_TOOLS` or `ASYNC_TOOLS`. Async tools must only dispatch.
- **An assignment item kind**: add it to `ItemKind` and the validator in `backend/curriculum/models.py`, grade it in `grading.py`, describe it in the generation prompt and schema, and add a widget to `WIDGETS` in `frontend/src/components/assignment/ItemWidgets.tsx` (plus `isAnswered` / `buildSubmission` in `draft.ts`).
- **A change to a project's progress**: write it as a function on `ProjectState` in `backend/curriculum/progress.py` and apply it with `StateManager.update_project`, never `save_project` on a copy you've held a while.
- **A tutor rule**: change `backend/agents/policy.py`, plus its directive in `directives.py` if it needs one, and test it in `tests/test_teacher.py`.
- **A WebSocket message**: add it to `backend/voice/protocol.py` (and `CLIENT_TYPES` / `SERVER_TYPES`), mirror it in `frontend/src/protocol.ts`, and handle it in `backend/api/ws.py` and `useTutorSession.ts`. `tests/test_protocol_sync.py` fails until both sides match.
- **A background worker**: write `async def handler(job, ctx) -> dict` in `backend/workers/` (return `{"summary": ...}`; that is what the Teacher hears), register it in `backend/workers/__init__.py`, and dispatch it with `services.jobs.dispatch(session, kind, payload)` or from an async tool. Pass `announce=False` for jobs the Teacher shouldn't hear about. Give its model calls a `purpose=` for telemetry.
- **A model price**: add the model with its effective date to `PRICES` in `backend/telemetry/pricing.py` (prices change; keep old entries).
- **An eval fixture**: copy an `evals/fixtures/fN_*.py`, add it to `ALL_FIXTURES`, and add a mutant in `evals/mutants.py` that your fixture catches.
