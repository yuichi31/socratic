# Phase 0 Prompts (3 Plan-Mode Passes for Claude Code)

Run each pass in **Plan Mode** (`Shift+Tab` until `plan mode on`, or `/plan`). After each pass goes green, **commit your changes with git** before running `/clear` for the next pass (remember `/rewind` does not undo files created by Bash commands like `uv init`).

---

## Pass 1: Skeleton, Config, Storage, DB & Two-Tier State

```text
Read @CLAUDE.md and @docs/project_spec.md before proposing a plan.

Build **Phase 0, Pass 1 ONLY**: project skeleton, configuration, StorageBackend, SQLModel DB, and Two-Tier State management. Do NOT build PDF ingestion, LLM providers, TeacherAgent, evals, frontend UI, or audio/WebSockets yet.

Deliverables:
1. Initialize a `uv` Python project (`pyproject.toml`, `.env.example`, `.gitignore`) with the layout from `CLAUDE.md` (`backend/{config.py,db,storage,state}`, `tests/`).
2. `backend/config.py`: `pydantic-settings` Settings loading `LLM_PROVIDER` (default `"gemini"`), `TEACHER_FAST_MODEL`, `QA_VISION_MODEL`, `DEEP_GRADER_MODEL`, `SCRIBE_FAST_MODEL`, `GEMINI_API_KEY`, `DATABASE_URL` (default local SQLite), and `STORAGE_DIR`.
3. `backend/storage/`: `StorageBackend` ABC (`save_bytes`, `load_bytes`, `exists`, `delete`) and `LocalDiskStorage` preventing path traversal.
4. `backend/db/`: SQLModel engine + Postgres-compatible tables with `user_id: str = "local"` on every table, persisting `ProjectState` (`project_id`, `user_id`, `title`, `deck_asset_key`, `total_slides`, `last_slide_index`, `target_depth`, `syllabus`, `misconceptions`, `notes_markdown`, `citations`, `assignments`, `rolling_summary`) and per-slide metadata (`slide_index`, `text_content`, `image_asset_key`).
5. `backend/state/`:
   - Pydantic v2 schemas: `TutorMode` (`CALIBRATE`, `EXPLAIN`, `SOCRATIC_PROBE`, `WHITEBOARD_CRITIQUE`, `ASSIGNMENT_DEBRIEF`), `SyllabusNode`, `Misconception`, `Citation`, `ProjectState`, `TurnRecord`, and `SessionState` (including `last_whiteboard_hash`, `last_whiteboard_summary`, `pending_events`, `recent_turns`).
   - `StateManager` supporting `create_project`, `get_project`, `save_project`, `start_session` (initializes at `last_slide_index`, `probe_attempts=0`), `record_interruption(session, turn_id, truncated_text)` (truncates the matching assistant turn in `recent_turns` and appends `[user interrupted]`), and `close_session(session, summary_text)` (persists `rolling_summary` and `last_slide_index` to `ProjectState` and drops ephemeral session state).
6. `tests/`: Offline `pytest` suite covering `LocalDiskStorage`, SQLModel CRUD/persistence, `ProjectState`/`SessionState` isolation, interruption truncation, and `close_session` persistence.

Verification Gate:
- Run `uv run pytest -v` and include the exact output in your summary.
```

---

## Pass 2: Permissive PDF Ingestion & Model-Agnostic Router

```text
Read @CLAUDE.md and @docs/project_spec.md before proposing a plan.

Build **Phase 0, Pass 2 ONLY**: permissive PDF ingestion and the model-agnostic LLM router with canonical `tool_choice`, Gemini thought-signature preservation and whole-turn history pruning. Do NOT build `TeacherAgent`, `JobRegistry`, evals, UI, or audio yet.

Deliverables:
1. `backend/ingestion/`:
   - Implement `ingest_pdf(user_id, project_id, pdf_bytes, storage, db_session)` using **`pypdfium2`** for both: render each page to PNG (saved via `StorageBackend`) and extract per-slide text with `page.get_textpage().get_text_range()` (saved to the slide metadata table). Do NOT use `pymupdf` or `pypdf`.
   - Implement `convert_pptx_to_pdf(pptx_path)` invoking headless LibreOffice (`soffice --headless --convert-to pdf`) with a clear, actionable error if `soffice` is not installed.
2. `backend/llm/`:
   - Canonical message schemas: `TextPart`, `ImagePart`, `ToolCallPart`, `ToolResultPart`, `CanonicalMessage`, `ToolDefinition`, `ModelResponse`.
   - Canonical `ToolChoice = Literal["auto", "none"] | ForcedTool(name: str)`, accepted by `BaseLLMProvider.generate(...)` and `ModelRouter.generate(...)`. `GeminiProvider` maps it to `FunctionCallingConfig` mode `AUTO` / `NONE` / `ANY` with `allowed_function_names=[name]`. `MockProvider` records the `tool_choice` it received on every request.
   - Every content part MUST include an opaque `provider_metadata: dict[str, Any] | None = None` field so Gemini 3 thought signatures survive serialization and history rebuilds intact.
   - History helper `trim_and_sanitize_turns(turns, max_turns=8)`:
     - A *turn* is one user message plus every model, tool-call and tool-result message up to the next user message.
     - Strips `ImagePart` binaries from historical turns (leaving a short text placeholder) while keeping every part's `provider_metadata`.
     - Keeps the last `max_turns` **whole** turns, so trimming never leaves orphaned tool calls/results or splits a thought-signature chain.
   - `BaseLLMProvider` ABC, `GeminiProvider` (via official `google-genai` SDK mapping canonical parts + `provider_metadata` round-trip, multimodal image inputs, and tool calling), and deterministic `MockProvider` for offline testing.
   - `ModelRouter` resolving configured roles (`teacher_fast`, `qa_vision`, `deep_grader`, `scribe_fast`) to provider/model pairs from `Settings`.
3. `tests/`: Offline `pytest` suite covering:
   - A 2-page PDF generated in memory with `reportlab` (add it as a dev-only dependency), ingested via `pypdfium2` + `LocalDiskStorage`; assert both PNGs and the extracted text.
   - `provider_metadata` round-trip preservation on `TextPart` and `ToolCallPart` through `GeminiProvider` translation helpers (mocked SDK client, no live API key required).
   - `trim_and_sanitize_turns` verifying historical image stripping and whole-turn pruning (no orphaned tool calls/results at the 8-turn boundary, `provider_metadata` intact).
   - `ModelRouter` role dispatch via `MockProvider`.
   - `tool_choice` mapping: `GeminiProvider` builds `ANY` + `allowed_function_names` for a forced tool, `AUTO` for `"auto"` and `NONE` for `"none"` (inspect the built request config; no network).

Verification Gate:
- Run `uv run pytest -v` and include the exact output in your summary.
```

---

## Pass 3: Teacher Agent, Job Registry & Split Mock/Live Eval Harness

```text
Read @CLAUDE.md and @docs/project_spec.md before proposing a plan.

Build **Phase 0, Pass 3 ONLY**: the in-memory `JobRegistry`, `TeacherAgent` turn runner, and the split Mock/Live 5-fixture eval harness. Do NOT scaffold frontend UI or audio/WebSockets.

Deliverables:
1. `backend/jobs/registry.py`:
   - Minimal in-memory `JobRegistry` for Phase 0 async tools (`draw_diagram`, `fact_check_slide`). Dispatching a job returns `{"status": "dispatched", "job_id": "..."}`, records the job payload, and appends a notice to `session_state.pending_events`.
2. `backend/agents/teacher.py`:
   - Compact mode directives for `CALIBRATE`, `EXPLAIN`, `SOCRATIC_PROBE`, `WHITEBOARD_CRITIQUE`, and `ASSIGNMENT_DEBRIEF` (no mega-prompt).
   - Tool definitions split cleanly:
     - **Synchronous state tools** (execute inline, no fake `job_id`):
       - `record_turn_assessment(assessment: "correct" | "partial" | "incorrect" | "no_idea", reason: str)` — keeps spoken replies as raw streamable text (no monolithic JSON reply wrapper) while giving the state machine deterministic assessment signals.
       - `log_misconception(chapter_id: str, concept: str, description: str)` — mutates `ProjectState.misconceptions`.
       - `update_syllabus_depth(chapter_id: str, depth: "intuition" | "implementation" | "math")` — mutates `ProjectState.syllabus`.
     - **Asynchronous background tools** (dispatched to `JobRegistry`):
       - `draw_diagram(intent: str, format: "mermaid" | "svg")`
       - `fact_check_slide(slide_index: int, claim: str)`
   - `run_teacher_turn(project_state, session_state, user_text, slide_png, whiteboard_png=None, whiteboard_summary=None)`:
     - Attaches `slide_png` to the active turn.
     - Attaches `whiteboard_png` when `whiteboard_hash != session_state.last_whiteboard_hash` **OR** when `session_state.mode == TutorMode.WHITEBOARD_CRITIQUE`; updates `last_whiteboard_hash` and `last_whiteboard_summary`.
     - Uses `trim_and_sanitize_turns` to strip older images and prune tool pairs atomically at 8 turns.
     - In `SOCRATIC_PROBE`, runs a **two-step turn** so the assessment shapes the reply in the same turn:
       - Step 1: call the model with `tool_choice=ForcedTool("record_turn_assessment")`, then apply the transition below.
       - Step 2: rebuild the directive from the updated state, return it in the tool result, and generate the reply with `tool_choice="auto"` and `record_turn_assessment` removed from the tool list (`draw_diagram` and the other tools stay available).
       - Other modes run a single step with `tool_choice="auto"`.
     - Anti-loop transition applied in step 1:
       - `correct`: reset `probe_attempts = 0`.
       - `partial` / `incorrect` / `no_idea`: increment `probe_attempts`. On attempt 1, stay in `SOCRATIC_PROBE` with the narrower-question directive. On attempt 2 (`probe_attempts >= 2`), switch `session_state.mode = TutorMode.EXPLAIN` so step 2 explains directly with no question, log the misconception if applicable, and reset `probe_attempts = 0` at the end of the turn.
3. `evals/`:
   - Programmatically generate the whiteboard test PNG fixture via Pillow (`A <-- B` labeled `"Data flows from A to B"`).
   - Build `evals/run_evals.py` supporting `--mode mock` and `--mode live`:
     - **`--mode mock` (deterministic plumbing checks — asserts ONLY what our code controls):**
       1. `record_turn_assessment("incorrect")` increments `probe_attempts` to 1.
       2. `record_interruption` preserves `[user interrupted]` in `recent_turns` passed to the model.
       3. `fact_check_slide` registers a real job in `JobRegistry` and appends to `pending_events`.
       4. Whiteboard PNG attaches on hash change AND stays attached on an unchanged hash during `WHITEBOARD_CRITIQUE`, while older turn images are stripped.
       5. Two consecutive `no_idea` turns: after turn 1, `probe_attempts == 1`. In turn 2, `MockProvider`'s recorded requests show step 1 forced `record_turn_assessment` and step 2 carried the `EXPLAIN` directive with `tool_choice="auto"`; the turn ends with `session_state.mode == TutorMode.EXPLAIN` and `session_state.probe_attempts == 0`.
     - **`--mode live` (behavioral evaluation via real Gemini calls + rubric/LLM judge):**
       1. Subtle technical misconception (catches error without sycophancy, stays concise).
       2. Barge-in truncation (respects `[user interrupted]`, pivots cleanly without assuming unsaid context).
       3. Outdated slide claim (dispatches `fact_check_slide` naturally).
       4. Whiteboard visual error (uses generated Pillow PNG in `WHITEBOARD_CRITIQUE` mode, catches the inverted `A <-- B` arrow).
       5. Anti-loop circuit breaker (two `"I have no idea"` turns -> the reply to the **second** one already explains directly with no follow-up question, and the turn ends with `mode == EXPLAIN` and `probe_attempts == 0`).
4. `tests/`: Offline `pytest` tests for `JobRegistry`, sync vs. async tool execution, whiteboard persistence rule, anti-loop state transitions, and the two-step turn (forced step 1, `auto` step 2 without `record_turn_assessment`, single step outside `SOCRATIC_PROBE`).

Verification Gate:
- Run `uv run pytest -v` and `uv run python evals/run_evals.py --mode mock` and include exact output in your summary.
- Do NOT run `--mode live` automatically unless explicitly asked.
```

---

## Optional Manual Live Check (After Pass 3 Is Committed)

Once your `.env` has a valid `GEMINI_API_KEY`, run this yourself whenever you tune prompts:

```bash
uv run python evals/run_evals.py --mode live
```