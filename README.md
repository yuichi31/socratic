# Socratic: AI voice tutor

A voice-first Socratic tutor that teaches from your own slide decks. You talk through the slides, interrupt it whenever you like, and sketch on a whiteboard it can critique. Each chapter ends with a graded checkpoint the tutor then debriefs, and the deck ends with a final exam that includes a spoken teach-back. The spec is in `docs/project_spec.md`, rules for Claude Code are in `CLAUDE.md`, and the decisions per phase are in `docs/phase0_notes.md`, `docs/phase1_notes.md` and `docs/phase2_notes.md`.

## Setup

```bash
uv sync                          # Python >= 3.10
cp .env.example .env             # set GEMINI_API_KEY; one key covers the LLM, STT and TTS
cd frontend && npm install && npm run build && cd ..
```

## Run

```bash
uv run python -m backend.api     # http://127.0.0.1:8000 serves the API and the built UI
```

Open it in Chrome or Edge and upload a PDF. PPTX also works if LibreOffice is installed. Turn the mic on and talk; speaking over the tutor interrupts it. Headphones work best, so the tutor's voice isn't picked up as yours. Without a key, upload, slides and the whiteboard still work, and the tutor reports that it isn't configured.

**Frontend development:** run `npm run dev` in `frontend/` (http://localhost:5173, which proxies `/api` to :8000) alongside the Python server.

## Checks

```bash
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
| `backend/config.py` | Settings: role-to-model mapping, speech models, server |
| `backend/services.py` | Wires every long-lived dependency (DB, storage, router, STT/TTS) |
| `backend/api/` | FastAPI: `projects.py` (REST), `ws.py` (session WebSocket), `app.py` (factory) |
| `backend/voice/` | `session.py` (STT → teacher → per-sentence TTS, barge-in), `timeline.py` (what was heard), `protocol.py` (WS contract) |
| `backend/speech/` | `STTProvider` / `TTSProvider` and the Gemini adapters |
| `backend/curriculum/` | Outline, calibration, checkpoints, final exam, grading (`service.py` is the entry point, `progress.py` the rules) |
| `backend/agents/teacher.py` | `TeacherAgent`: streams one turn (assessment phase, then reply phase) |
| `backend/agents/policy.py` | Anti-loop circuit breaker and mode switching (pure rules, no I/O) |
| `backend/agents/context.py` | System prompt, current-turn message, whiteboard attachment rule |
| `backend/agents/sentences.py`, `directives.py`, `tools.py` | Sentence splitting for TTS; directive texts; tool schemas and execution |
| `backend/llm/` | Canonical schemas, `ModelRouter`, providers (Gemini, Mock), history trimming |
| `backend/state/`, `db/`, `storage/`, `ingestion/`, `jobs/` | Two-tier state, tables, assets, PDF/PPTX ingestion + `SlideStore`, async job registry |
| `frontend/src/session/useTutorSession.ts` | WebSocket, playback, mic and transcript for one session (barge-in lives here) |
| `frontend/src/audio/` | `player.ts` (gapless PCM, instant stop), `playbackClock.ts` (ms played), `mic.ts` (VAD), `wav.ts` |
| `frontend/src/components/` | `StudyView`, `SlideViewer`, `TranscriptPanel`, `CoursePanel`, `Composer`, `WhiteboardDrawer` / `WhiteboardCanvas`, `ProjectPicker` |
| `frontend/src/components/assignment/` | `AssignmentPanel`, one widget per item kind (`ItemWidgets.tsx`), drafts → submission (`draft.ts`) |
| `evals/` | 6 fixtures (mock structural + live rubric), harness, judge, mutation check |
| `scripts/ui_smoke.py` | Browser smoke test |

## Adding things

- **An LLM provider** (OpenAI, Anthropic, ...): subclass `BaseLLMProvider` in `backend/llm/providers/` and implement `generate` and `stream`. Keep every part's `provider_metadata` round-tripping. Register it in `ModelRouter._provider` and add translation tests like `tests/test_gemini_provider.py`.
- **A speech vendor**: implement `STTProvider` and/or `TTSProvider` in `backend/speech/<vendor>.py` (TTS yields s16le mono `AudioChunk`s), add a branch in `backend/speech/factory.py`, and test it like `tests/test_speech.py`.
- **A tool**: add an argument model and description in `backend/agents/tools.py`, and put the name in `SYNC_TOOLS` or `ASYNC_TOOLS`. Async tools must only dispatch.
- **An assignment item kind**: add it to `ItemKind` and the validator in `backend/curriculum/models.py`, grade it in `grading.py`, describe it in the generation prompt and schema, and add a widget to `WIDGETS` in `frontend/src/components/assignment/ItemWidgets.tsx` (plus `isAnswered` / `buildSubmission` in `draft.ts`).
- **A change to a project's progress**: write it as a function on `ProjectState` in `backend/curriculum/progress.py` and apply it with `StateManager.update_project`, never `save_project` on a copy you've held a while.
- **A tutor rule**: change `backend/agents/policy.py`, plus its directive in `directives.py` if it needs one, and test it in `tests/test_teacher.py`.
- **A WebSocket message**: add it to `backend/voice/protocol.py` (and `CLIENT_TYPES` / `SERVER_TYPES`), mirror it in `frontend/src/protocol.ts`, and handle it in `backend/api/ws.py` and `useTutorSession.ts`. `tests/test_protocol_sync.py` fails until both sides match.
- **An eval fixture**: copy an `evals/fixtures/fN_*.py`, add it to `ALL_FIXTURES`, and add a mutant in `evals/mutants.py` that your fixture catches.
