# Phase 3 notes: go-live engineering, visuals and the Scribe

Built 2026-12-09, in one pass covering roadmap stage 1 (the engineering parts) and stage 2 (Phase 3). Every model path was checked against the real Gemini API from the developer laptop; nothing new was built against mocks alone.

## What was built

| Area | Where | What it does |
|---|---|---|
| Fast assessor | `config.py` (`assessor_fast`), `agents/teacher.py`, `agents/directives.py` | Step 1 of a SOCRATIC_PROBE turn runs on a small fast model; an incorrect answer's misconception is logged in that step |
| Resilience | `llm/router.py`, `llm/providers/gemini.py`, `speech/gemini.py`, `agents/teacher.py`, `voice/session.py` | Retries with backoff on 429/5xx/timeouts, per-role timeouts, errors with "Try again", failed turns leave no trace |
| Telemetry | `telemetry/` (`context.py`, `pricing.py`, `recorder.py`, `speech.py`) | Every model and speech call recorded with tokens, cost, latency, purpose; per-turn timings; `stats` WS message; `GET /api/projects/{id}/usage` |
| Job workers | `jobs/registry.py` | Registered handlers run as asyncio tasks for live sessions; bounded, cancellable, status pushed to the browser |
| Visual Worker | `workers/visual.py`, `frontend/src/whiteboard/diagrams.ts` | `draw_diagram`: Mermaid or SVG → browser render → PNG → vision check → pinned on the whiteboard (1 retry) |
| Scribe | `workers/scribe.py`, `voice/session.py` | Notes every 4 turns and on chapter change; final notes and a new `rolling_summary` when the session closes |
| Fact-check | `workers/factcheck.py`, `llm/providers/gemini.py` (`grounded=True`) | `fact_check_slide`: one Google-Search-grounded call → `Citation` with verdict, note and real source URLs |
| Frontend | `StudyView`, `NotesPanel`, `SessionMeters`, `WhiteboardDrawer/Canvas`, `useTutorSession` | Notes tab, job chips, stats badge, diagrams on the board, Try again |
| Tooling | `scripts/live_check.py`, `start.sh`, `check_all.sh`, `.github/workflows/ci.yml`, `evals/fixtures/f7_*` | Live preflight, one-command start, all checks, CI, grading-consistency eval |

## Measurements (real API, 2026-12-09)

**Probe-turn latency**, first spoken token, 8 student answers per variant (4 easy, 4 tricky), same prompts and tools as the tutor:

| Variant | Step 1 | First token | Assessment |
|---|---|---|---|
| Hydrogen medium + medium (before) | 2.0 s | 4.3 s | 8/8 |
| Hydrogen low + low | 1.9 s | 3.6 s | 8/8 |
| Hydrogen minimal | — | — | 400: Gemini 4 rejects `minimal` |
| Collapsed single stream (assessment header + reply), Hydrogen low | — | 3.0 s (one 8.2 s) | 6/8 |
| Flash-Lite minimal assessor + Hydrogen low reply | 0.77 s | 2.1 s | 8/8 |
| **Same, misconception folded into step 1 (shipped)** | **0.76 s** | **1.96 s** | **8/8** |

- Thinking was not step 1's main cost: low thinking saved ~0.1 s; Hydrogen has ~1.8 s base latency.
- On wrong answers the reply opened with a `log_misconception` tool call, so nothing was spoken until a second model call. Logging the misconception in step 1 and dropping that instruction from the reply's directive removed the stall.
- **TTS** first audio is ~0.5 s on a warm connection whether the text is 5, 14 or 30 words, so splitting sentences into clauses would not help. The first call on a cold connection took ~1.0 s, hence the warm-up at session start.
- **Search grounding** works on `gemini-4-hydrogen`: one fact-check took 7.6 s and returned 4 queries and real sources.
- **Diagrams:** four Gemini-written diagrams (2 Mermaid, 2 SVG) all rendered in Chrome and passed `qa_vision` (6–11 s per check). A deliberately broken image (overlapping boxes, clipped label) failed with specific problems and a usable fix.

## Decisions

1. **Two-step probe turn kept; collapsed stream rejected.** It was slower, lost the assessment on 2 of 8 answers (the model called a tool before writing its header), and would have given up the deterministic breaker.
2. **New role `assessor_fast`,** falling back to the teacher's model and thinking level when unset, so existing `.env` files keep working.
3. **Rendering happens in the browser** for both Mermaid and SVG. The PNG checked is exactly what the student sees, and the server needs no renderer or native dependency. This deviates from the spec's "server-side render".
4. **No web image search fallback.** A diagram that fails its check twice is dropped. Adding image search would need a second key (Brave/Serper) and another bill.
5. **Fact-check sources come only from grounding metadata,** never from the model's text, so URLs can't be invented. Grounded prompts: 5,000 a month free on the paid tier, then $14 per 1,000 search queries.
6. **Notes are merged, never rewritten.** The Scribe returns new bullets; `merge_notes` (pure) appends them under the chapter heading and skips duplicates, so notes can't be lost by a bad model reply.
7. **Summary at session close** uses the whole session's conversation (kept in `VoiceSession._log`, capped at ~14k characters from the end), not just the last 8 turns.
8. **Telemetry never breaks a call:** recording errors are logged and swallowed. TTS tokens are estimated (25 audio tokens/s) and flagged `estimated`.
9. **Prices live in a dated table** (`telemetry/pricing.py`) because several changed on 2026-12-01 and 2027-01-01. A model missing from the table is logged with cost `None`, not guessed.
10. **A turn that fails before anything was spoken is forgotten** (mode and probe count restored) and the browser offers "Try again" with the same text. A turn that fails mid-speech is kept like an interrupted one.
11. **`log_misconception` stays available in the reply step.** Eval fixture 1 requires it, and other modes still use it; only the instruction to call it is dropped once step 1 has logged.

## New dependencies

`@excalidraw/mermaid-to-excalidraw` (MIT; renders Mermaid with `pele`, also MIT) and `react-markdown` (MIT). No new Python packages.

## Not verified yet

- **A full session in the real UI with the real API.** That is the user's one-shot test (`docs/test_plan.md`). Neither development environment could run a browser against the live API: the cloud workspace can't reach Gemini, and the laptop VM has no browser.
- **Excalidraw fonts** load from esm.sh at runtime (the library's default); offline, the hand-drawn font falls back.
- **The spec's validation gate:** two real 30-minute sessions and a 48-hour recall check.

## Hardening pass (2026-12-09)

- **Debrief voice & barge-in:** `useTutorSession` now adopts `msg.turn_id` on `sentence` messages (not only `transcript`), and guards against stale late chunks via `interruptedTurn`, so app-initiated `ASSIGNMENT_DEBRIEF` turns play audio and support barge-in.
- **Context & UI completeness:** `TurnContext` includes `chapter_id` and 1-line adjacent slide summaries; `CoursePanel` displays `open_misconceptions` and target depth; `StudyView` clears `hideSlide` when leaving the assignment tab, skips switching mode on failed calibration, and offers a `Reconnect` button alongside WS backoff reconnect.
- **Telemetry & tenant boundaries:** `CurriculumService` tags all syllabus/checkpoint/exam/grading/teach-back STT calls with `project_id`; `UsageRecorder` filters queries by `user_id`; `MeteredTTS` skips token charges on failed zero-audio calls.
- **Resilience & cleanup:** `GeminiSTT` / `GeminiTTS` enforce `stt_timeout_s` / `tts_timeout_s`; retryable TTS failures degrade per turn instead of permanently for the session; failed PDF uploads roll back orphaned projects/assets; `DELETE /api/projects/{project_id}` removes a deck and its assets; invalid base64 submissions map to HTTP 422; `JobRegistry` snapshots listener payloads and prunes detached sessions; `LocalDiskStorage` uses unique temp filenames; `clean_svg` and `svgSize` handle slash-delimited attributes, `data:` URIs, percentage sizes, and dimension clamping.
