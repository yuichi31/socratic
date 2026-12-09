# Engineering Roadmap

_Last updated 2026-12-09. Owner: Yunqi. Update this file when a stage is finished or the plan changes._

## Where we are

| Area | Status |
|---|---|
| Phases 0–2: state, router, teacher, voice loop, barge-in, whiteboard, curriculum, grading | Done |
| Stage 1 engineering: live preflight, telemetry, retries/timeouts, fast assessor, CI, grading-consistency eval | Done 2026-12-09 (`docs/phase3_notes.md`) |
| Phase 3: job workers, Visual Worker, Scribe (notes + session summary), fact-check | Done 2026-12-09 |
| Real API | Every model path verified with real calls (`scripts/live_check.py` 11/11; diagrams rendered in Chrome and checked) |
| Full session in the real UI with the real API | **Not yet: the one-shot test (`docs/test_plan.md`)** |
| Spec validation gate (two 30-minute sessions, 48-hour recall) | Not yet |

Offline checks at last run: 198 backend tests, 7/7 mock evals, 9/9 mutants, 19 frontend tests, 11/11 UI smoke checks.

### Models (see `.env.example`; policy: newest stable model per role)

| Slot | Model | Thinking | Paid price per 1M tokens (Dec 2026) |
|---|---|---|---|
| `teacher_fast` | `gemini-4-hydrogen` | low | $1.50 in / $7.50 out |
| `assessor_fast` | `gemini-3.5-flash-lite` | minimal | $0.30 / $2.50 |
| `qa_vision` | `gemini-4-hydrogen` | medium | $1.50 / $7.50 |
| `deep_grader` | `gemini-4-neon` | medium | $3 / $15 |
| `scribe_fast` | `gemini-3.5-flash-lite` | medium | $0.30 / $2.50 |
| STT | `gemini-3.5-transcribe` | — | about $0.005 per audio minute |
| TTS | `gemini-3.8-flash-lite-tts` | — | $6 per 1M audio tokens, $12 from 2027-01-01 |

Measured: a probe turn's first spoken token went from 4.3 s to about 2.0 s, plus about 0.5 s to first audio on a warm connection. Fact-check grounding: 5,000 prompts a month free, then $14 per 1,000 queries.

## Now: test and validate

1. **One-shot test** (`docs/test_plan.md`, about 45 minutes). Fix what it finds.
2. **Validation gate.** Two real 30-minute sessions on a hard deck, then a 48-hour recall check. Use the per-session usage endpoint to confirm cost and latency over a realistic session.
3. **Tune with real numbers:**
   - Teacher thinking `low` vs `medium`, if replies feel shallow.
   - Neon vs Hydrogen for grading; check `f7` live consistency.
   - Notes cadence: `NOTES_EVERY_TURNS`.
   - Context caching on the teacher prompt, if input tokens dominate the cost.

## Later: hardening

- **Alembic** before any non-additive schema change. `init_db` only adds missing columns and tables.
- **Model churn.** Retired IDs are silently re-routed: Argon is retired 2026-12-15, two months after it reached general availability. On every model change:
  - pin explicit IDs;
  - update `telemetry/pricing.py`;
  - run `scripts/live_check.py` and the live evals.
- **Self-host Excalidraw fonts.** They load from esm.sh today; offline, the hand-drawn font falls back.
- **Gemini 4 Live spike.** One speech-to-speech model, about $0.023 per minute and 0.39 s to first audio. It would mean re-doing the two-step probe, sentence-level barge-in and TTS cues. Prototype it on a branch and compare it against the measured pipeline.

## Parking lot (from the spec)

- Cross-topic knowledge graph exported from each `ProjectState`.
- Text-span highlighting on PDF slides.
- Web image search as a diagram fallback (needs a second key: Brave or Serper).
- Real auth, billing, cloud deployment: Postgres, plus S3 or R2 behind `StorageBackend`.
