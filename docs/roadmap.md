# Engineering Roadmap

_Last updated 2026-12-09. Owner: Yunqi. Update this file when a stage is finished or the plan changes._

## Where we are

| Area | Status |
|---|---|
| Phase 0: state, router, ingestion, teacher agent, eval harness | Done |
| Phase 1: streaming voice loop, barge-in, React app, whiteboard | Done, verified offline only |
| Phase 2: syllabus, calibration, checkpoints, grading, debrief, final exam | Done, verified offline only |
| Real Gemini calls | **Never run.** The key is in `.env` now, but no live session or live eval has happened |
| Phase 3: Visual Worker, Scribe Agent | Not started. `draw_diagram` and `fact_check_slide` dispatch jobs that do nothing |
| Session summaries | Gap: `close_session` re-saves the old `rolling_summary`; nothing writes a new one until the Scribe exists |

Offline checks at last run: 167 backend tests, 6/6 mock evals, 8/8 mutants, 12 frontend tests, 9/9 UI smoke checks.

### Models (see `.env.example`; policy: newest stable model per role)

| Slot | Model | Paid price per 1M tokens (Dec 2026) |
|---|---|---|
| `teacher_fast`, `qa_vision` | `gemini-4-hydrogen` | $1.50 in / $7.50 out |
| `deep_grader` | `gemini-4-neon` | $3 / $15 |
| `scribe_fast` | `gemini-3.5-flash-lite` | $0.30 / $2.50 |
| STT | `gemini-3.5-transcribe` | about $0.005 per audio minute |
| TTS | `gemini-3.8-flash-lite-tts` | $6 per 1M audio tokens, $12 from 2027-01-01 |

`THINKING_LEVEL=medium` for every role (per-role overrides exist). Thinking tokens bill as output and delay the first spoken word, so this is the main cost and latency knob. Estimated cost is $1.50–3 per 30-minute session; this is unmeasured until stage 1 below.

## Stage 1 (now): go live — the gate before Phase 3

Goal: the app works against real Gemini, and we have real numbers for cost, latency and teaching quality.

1. **First live run.** Boot with the key, upload a real deck, then hold a 10–15 minute session. Fix whatever breaks. Likely failure points:
   - a model rejecting `thinking_level` (Flash-Lite during syllabus extraction is the most likely);
   - thought-signature round-trips on Gemini 4;
   - browser `audio/webm` through STT;
   - TTS streaming gaps.
2. **Live evals.** Run `evals/run_evals.py --mode live` and fix the prompts and policy issues it surfaces. Add a grading-consistency eval: grade the same answer twice and compare the scores.
3. **Usage and latency log.** Record, for every model call:
   - role and model;
   - input, output and thinking tokens (the Gemini adapter already parses `usage`);
   - total latency and time to first token.

   Also record each turn's breakdown: STT, then the teacher's first sentence, then the first audio. Write a per-session summary showing cost and the latency breakdown against the spec's 1.5–2.5 s budget.
4. **Tune with the numbers.** Use the stage 3 log to choose:
   - the teacher's thinking level (`low` or `medium`);
   - Hydrogen or Neon for grading;
   - whether context caching on the teacher's system prompt and tools is worth adding.
5. **Resilience.** Add retry with backoff on 429/5xx, a timeout per role (Google's Gemini 4 migration notes say to review timeouts), and a clear message in the UI when a model call fails, rather than a silent stall.
6. **CI.** A GitHub Action runs on every push: pytest, mock evals, mutants, and the frontend tests and typecheck. It needs no key and costs nothing.
7. **Spec validation gate.** Two real 30-minute sessions on a hard deck, then a 48-hour recall check. Whether whiteboard use and recall actually improve decides how much Phase 3 is worth.

Exit criteria:
- a full session (calibrate → teach → checkpoint → debrief) runs without errors;
- live evals pass;
- the cost per session and the latency to first word are measured and acceptable.

## Stage 2: Phase 3 — visuals and scribe

Goal: the tutor can draw, keeps notes, cites sources, and remembers sessions.

1. **Real job workers.** Turn `JobRegistry` into in-process asyncio workers with:
   - bounded concurrency;
   - cancellation when the session closes;
   - completion pushed over the WebSocket.

   A separate queue (Redis/arq) is only needed once there is more than one server process. That isn't true for personal use.
2. **Visual Worker (`draw_diagram`):**
   - Mermaid for flowcharts and architectures, converted to editable Excalidraw shapes in the browser;
   - raw SVG for spatial and maths figures, rendered to PNG on the server (check the renderer's licence; the repo uses permissive licences only);
   - a `qa_vision` check returning strict JSON `{"pass", "fix"}`, with one retry, after which the figure is dropped;
   - a parallel web image search as the fallback, pinned with its source URL.
3. **Scribe Agent:**
   - live analogy-focused notes (`notes_markdown`);
   - compresses the session into `rolling_summary` at session close, which closes the gap above;
   - `fact_check_slide` → citation cards.
4. **Frontend.** A notes panel, citation cards, and diagrams pinned on the whiteboard.
5. **Evals.** Add fixtures for diagram dispatch and QA retry, and for summary carry-over between sessions.

This adds 3–5 new model call sites (diagram generation, vision QA, scribe notes, summary, fact-check). Re-check the per-session cost with the stage 1 log afterwards.

## Stage 3 (later): hardening

- **Alembic** before any non-additive schema change. `init_db` only adds missing columns.
- **Model churn.** Google retired Argon two months after it reached general availability. On every model change:
  - pin explicit IDs;
  - re-run the live evals;
  - check the deprecations page, because retired IDs are silently re-routed to another model.
- **Gemini 4 Live spike.** One speech-to-speech model in place of STT, teacher and TTS, at about $0.023 per minute and 0.39 s to first audio. It would mean re-doing:
  - the two-step probe turn;
  - sentence-level barge-in;
  - TTS delivery cues.

  Prototype it on a branch first and compare it against the measured pipeline.
- **One-command start on Windows** (backend plus built frontend).

## Parking lot (from the spec)

- Cross-topic knowledge graph exported from each `ProjectState`.
- Text-span highlighting on PDF slides.
- Real auth, billing, cloud deployment: Postgres, plus S3 or R2 behind `StorageBackend`.

## Decisions needed

| Decision | When | Options |
|---|---|---|
| Teacher thinking level | After stage 1, step 3 | `low` (faster, cheaper) vs `medium` |
| Grader model | After the live evals | Neon vs Hydrogen (half the price) |
| Web image search and fact-check source | Before stage 2, step 2 | A search API (Brave, Serper or Tavily; adds a second key) vs Gemini's built-in Google Search grounding (one key; check its price) |
| Keep the pipelined voice design | After stage 1's gate | Keep it, or spike Gemini 4 Live |
