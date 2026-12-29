# CLAUDE.md — AI Socratic Voice Tutor

Read `docs/project_spec.md` before planning or changing architecture. It is the source of truth for scope, state design, and phase boundaries.

## Verification Commands (`uv` Standardized)
Run these before considering any task done and include their exact output in your final summary:
- Offline unit & integration tests: `uv run pytest -v`
- Offline deterministic plumbing evals: `uv run python evals/run_evals.py --mode mock`
- After changing fixtures, `backend/agents/` or `backend/state/manager.py`: `uv run python evals/mutants.py` (every planted bug must still be caught)
- After changing `backend/knowledge/names.py`: `uv run python -m evals.concept_links` (held-out precision stays 1.00)
- After frontend changes: `cd frontend && npm test && npm run typecheck`; for UI behaviour also `uv run --with playwright python scripts/ui_smoke.py` against a running server

**Live Evals Are Manual Only:** Do **not** run `uv run python evals/run_evals.py --mode live` automatically during routine tasks (it incurs API cost and varies run-to-run). Run live evals only when explicitly asked.

## Eval Integrity Rule (Strict)
- **Never edit eval fixtures, expected outputs, rubric assertions, or mock scripts to make a failing eval or test pass.** Fix the production code or prompt logic instead. If a fixture itself has a genuine bug, stop and ask before changing it.

## Architectural Invariants (Do Not Break)
1. **Model-Agnostic Routing & Thought-Signature Safety (Gemini Default):**
   - Never call a provider SDK (`google-genai`, `openai`, `anthropic`) directly inside agents, endpoints, or services. Vendor SDK imports live only in `backend/llm/providers/` and `backend/speech/<vendor>.py`; everything else uses `ModelRouter`, `STTProvider` and `TTSProvider` (via `Services`).
   - Route every LLM call through `backend/llm/router.py` using canonical parts (`TextPart`, `ImagePart`, `ToolCallPart`, `ToolResultPart`). Tool forcing uses the canonical `tool_choice` (`"auto" | "none" | {"tool": name}`); only provider adapters translate it (Gemini: `AUTO` / `NONE` / `ANY` + `allowed_function_names`).
   - Providers raise `TransientProviderError` (retryable) or `ProviderError`, never SDK errors; retries, timeouts and thinking levels are applied in `ModelRouter` only. Pass `purpose=` on every call so telemetry can attribute it.
   - Every canonical content part MUST preserve an opaque `provider_metadata: dict[str, Any] | None` field so Gemini 3 thought signatures survive history round-trips intact.
   - Default provider is Gemini via `google-genai`. Read role-to-model mappings (`teacher_fast`, `assessor_fast`, `qa_vision`, `deep_grader`, `scribe_fast`) from `backend/config.py` / `.env`—never hardcode model names across modules. Model policy: every role uses the newest stable Gemini model for that role; before changing `.env.example`, verify IDs against the Gemini models page and changelog (deprecated models get silently re-routed).
2. **Strict Two-Tier State Separation:**
   - `ProjectState` is persistent and keyed by `(user_id, project_id)`: holds `syllabus` (including per-subtopic `concepts` & `mastery_score`), `misconceptions`, `notes_markdown`, `slide_notes` (per-slide point-form bullets), `notes_mode` (`"auto" | "manual"`), `citations`, `diagrams`, `assignments`, `last_slide_index`, and `rolling_summary`, and computes `readiness_summary()`.
   - `SessionState` is ephemeral and keyed by `session_id -> project_id`: holds `mode`, `current_slide_index`, `probe_attempts`, `active_turn_id`, `last_whiteboard_hash`, `last_whiteboard_summary`, `pending_events`, and `recent_turns` (max 8 verbatim turns).
   - Never persist ephemeral turn/barge-in flags in `ProjectState`; never rely on `SessionState` for cross-session memory.
   - Change a stored project only through `StateManager.update_project(user_id, project_id, change)` with a rule from `backend/curriculum/progress.py` (or a new one there). Never `save_project` a copy you've held across an `await`: the voice session and REST handlers each hold copies, and a whole-object save silently undoes the other's changes.
3. **Local-First, Commercialization-Ready Boundaries:**
   - All asset I/O (PDFs, slide PNGs, canvas PNGs) MUST go through `backend/storage/base.py` (`StorageBackend` -> `LocalDiskStorage`). No raw `open()` asset paths inside business logic.
   - All DB persistence MUST use SQLModel/SQLAlchemy with Postgres-compatible types (running on SQLite locally). Every DB table MUST include `user_id: str` (defaulting to `"local"`).
   - Use permissively licensed **`pypdfium2`** for both rendering and text extraction—never introduce AGPL `pymupdf` (`fitz`), and don't add `pypdf`. Tests generate PDFs with `reportlab` (dev-only dependency).
4. **Dual-Clock Tools, Context Hygiene & Anti-Loop Logic:**
   - **Synchronous state & UI tools** (`record_turn_assessment`, `log_misconception`, `resolve_misconception`, `update_syllabus_depth`, `annotate_slide`, `go_to_slide`, `move_slide_value`) execute inline without fake `job_id`s; `annotate_slide` streams `slide_annotation` vector marks and `go_to_slide` emits `SlideChangeEvent` (`StateUpdate`) directly over WebSocket.
   - **Asynchronous background tools** (`draw_diagram`, `fact_check_slide`) dispatch through `JobRegistry`, return `{"status": "dispatched", "job_id": "..."}`, and append updates to `SessionState.pending_events`. Their handlers live in `backend/workers/` and run only for attached (live) sessions.
   - The Scribe merges notes (`workers/scribe.merge_notes` / `merge_diagram_note`) and merges per-slide bullet points (`merge_slide_notes`) when `slide_index` is present; it skips `scribe_notes` completely when `project.notes_mode == "manual"`. The session summary is written at session close. Fact-check sources come only from grounding metadata, never from model text.
   - Diagrams are rendered in the browser (`InlineDiagramCard` in chat/Notes + Excalidraw whiteboard on demand) and checked by `qa_vision` before they are shown; at most one retry, then they are dropped.
   - Never force monolithic JSON wrappers around the Teacher's spoken reply (that breaks Phase 1 TTS streaming); read answer classification from `record_turn_assessment`.
   - **Two-step turn in `SOCRATIC_PROBE`:** step 1 runs on `assessor_fast`, forces `tool_choice={"tool": "record_turn_assessment"}`, applies the state transition and logs an incorrect answer's misconception; step 2 generates the reply under the updated directive with `tool_choice="auto"` and with `record_turn_assessment` removed from its tool list. Other modes are single-step.
   - Attach the current slide PNG to the active turn. Attach the whiteboard PNG when `whiteboard_hash` changed **OR** when `mode == WHITEBOARD_CRITIQUE`, and keep `last_whiteboard_summary` updated. Strip image bytes from older turns in `recent_turns`.
   - A *turn* is one user message plus every model/tool message up to the next user message. Trim `recent_turns` to the last 8 **whole** turns, so no orphaned tool messages or broken signature chains remain.
   - On `probe_attempts == 1`, probe narrower with an analogy; on `probe_attempts >= 2`, switch to `EXPLAIN`, explain directly without quizzing, and reset `probe_attempts = 0`, all within the same turn as the assessment that triggered it.
   - Latency is measured, not guessed: check changes to the turn pipeline against the `stats` timings and `scripts/live_check.py`. A turn that fails before speaking is not recorded (mode and probe count restored).
   - Model and speech calls are `async`. The teacher turn streams (`TeacherAgent.stream_turn` yields sentences); never block the event loop on a model call. A cancelled turn must still be recorded with valid history (no tool call without its result).
   - TTS text is spoken verbatim: delivery cues go through `TTSProvider.synthesize(style=...)` (Gemini `speech_metadata`), never into the text.
   - The WebSocket contract lives in `backend/voice/protocol.py`; mirror every change in `frontend/src/protocol.ts` (`tests/test_protocol_sync.py` enforces it).
   - Answers and rubrics never reach the browser before grading: serialise assignments with `Assignment.public()`. Grading verdicts come from score thresholds in `grading.py`, not from the model.
   - Structured model output goes through `backend/llm/structured.generate_json` (flat JSON schema plus Pydantic validation, one retry).
   - A generated slide is a **spec** (`authoring/spec.py`): text, one figure and its formulas, never HTML or coordinates. The slide engine (`frontend/src/slides`) draws it both in the lesson and in headless Chrome. After changing it run `npm run build:slides` (in `frontend/`) and commit `backend/authoring/engine/`. A new need is a new figure kind or field, not free-form markup. Every lecture plan and outline states the why, the assumed knowledge (with refreshers and check questions) and measurable objectives.
   - Numbers on slides come from formulas in the spec, or from `authoring/compute.py` (code execution) when a lecture has none; never make that step a reason to fail a slide. Extra slides attach after a deck slide (`ProjectState.extra_slides`, "5a"); never renumber deck slides.
   - Every visible feature is optional: it has a setting in `frontend/src/settings/schema.ts`, and when it is off it leaves the screen, the command list and (via `TutorStyle`) the tutor's tools. Don't add a control to the lesson screen that `docs/phase6_notes.md` ("What may be on screen") rules out.
   - What a student has of a skill is worked out on read (`skills/standing.py`), never stored. The pupil (`agents/pupil.py`) may only answer from words the student said; keep that check in code, not in the prompt.
   - Nothing blinks: what appears arrives and what goes leaves (`useLeaving`, `styles/motion.css`, tokens for every duration). Anything animated from script checks `lessMotion()`.
   - Tutor preferences travel in `preferences.style` and live in `SessionState.style`; the browser owns them, the server never stores them. `BREAKER_THRESHOLD` stays the default for tries; hints don't count as tries.
   - Drive `TeacherAgent` via compact mode directives (`CALIBRATE`, `EXPLAIN`, `SOCRATIC_PROBE`, `REPLY`, `GUESS`, `WHITEBOARD_CRITIQUE`, `ASSIGNMENT_DEBRIEF`)—no mega-prompts.

## Code Standards (an engineer new to the repo must follow it in 2 months)
- **One job per module.** Each module's docstring says what it owns and where the neighbouring concerns live. If a file grows past ~250 lines or starts doing two jobs, split it (see `backend/agents/`: teacher / policy / context / directives / tools).
- **Keep rules separate from I/O.** Behaviour rules are plain functions with no model, DB or network calls (e.g. `agents/policy.py`), so they can be tested without mocks. I/O sits behind the existing interfaces.
- **Extend, don't fork.** Add to `StorageBackend`, `BaseLLMProvider`, `STTProvider`/`TTSProvider`, `ToolExecutor`/`tools.py`, `Fixture` and `MUTANTS` before creating a parallel mechanism. Follow the README "Adding things" recipes.
- **Domain names and named constants.** No magic numbers (`BREAKER_THRESHOLD`, `MAX_REPLY_STEPS`, `MAX_RECENT_TURNS`). Comments explain *why*, not what.
- **Every behaviour change ships with a test.** Every new eval fixture gets a mutant in `evals/mutants.py` that it catches.
- **Write decisions down.** Anything the spec doesn't cover goes in `docs/phase<N>_notes.md`, not only in a commit message.

## Repo Layout & Scope Discipline
- Layout: `backend/{config.py,services.py,api,voice,speech,curriculum,knowledge,skills,db,storage,ingestion,authoring,llm,state,agents,jobs,workers,telemetry}`, `frontend/` (React + Vite), `evals/{fixtures,harness,checks,images,judge,mutants,run_evals}`, `scripts/`, `tests/`, `docs/`. `README.md` has the module map and "Adding things" recipes; keep both current.
- Build strictly within the requested phase. Phases 0–13 exist (13, one room behind the whole app, `frontend/src/world/`, on this branch, in `docs/phase13_notes.md`: nothing breaks off the stone except for something the student did, and every screen must work without WebGL; statue, stone, colour and how topics show are the student's choice, so never write a screen for one of them; 12, sculptures, the hill and the garden, on this branch, in `docs/phase12_notes.md`; 11, the second look, also on this branch, in `docs/phase11_notes.md`: read its six rules before touching CSS, `styles/spacing.test.ts` holds you to the first; 10, folders, the 3D map and the fuller skill tree, in `docs/phase10_notes.md`; 9, skill trees, the pupil and offline lectures, in `docs/phase9_notes.md`; 8, live slides and the knowledge map, in `docs/phase8_notes.md`; 7, motion, in `docs/phase7_notes.md`; 6 in `docs/phase6_notes.md`: settings and presets, three layouts, quiz cards in the conversation, opening questions, hints; v2 in `docs/phase5_notes.md`: numbers by code, quality log + redo, fast start, extra slides, review cards, quality suite; backend, voice WebSocket, Hold-to-Talk & cadence/speed TTS, editorial chat-app studio, professor-planned lecture authoring (`docs/phase4b_notes.md`), Zoom live annotations, inline diagrams, mastery heatmap & readiness dashboard, checkpoints & final exam, Visual Worker, Scribe, fact-check, telemetry). Scoped Phase 5–7 items and deferred hardening live in `docs/roadmap.md`.
- Live checks (`scripts/live_check.py`, `evals --mode live`) cost money: run them when the user asks or when verifying a change to model calls they asked for.
- New DB columns must be nullable or have a `server_default` (`init_db` adds them to existing databases; it never renames or drops). Anything else needs a real migration (Alembic).
- Standardize on `uv` and `pyproject.toml`. Never read or commit `.env`; maintain `.env.example`.
- `uv add` is not pre-approved: say why a new package is needed when you ask.