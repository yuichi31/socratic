# Engineering Roadmap

_Last updated 2026-12-25. Owner: Yunqi. Update this file when a stage is finished or scope changes._

## Where we are

| Area | Status |
|---|---|
| Phases 0–2: state, router, teacher, voice loop, barge-in, whiteboard, curriculum, grading | Done |
| Stage 1 engineering: live preflight, telemetry, retries/timeouts, fast assessor, CI, grading-consistency eval | Done 2026-12-09 (`docs/phase3_notes.md`) |
| Phase 3: job workers, Visual Worker, Scribe (notes + session summary), fact-check | Done 2026-12-09 (`docs/phase3_notes.md`) |
| Phase 4: Hold-to-Talk (`Space`), cadence/speed slider, chat-app home + ~28% sidebar, one-shot prompt/notes deck generator, Zoom live annotations, inline visual chat/notes diagrams, subtopic mastery heatmap & readiness dashboard, professor-led Auto-flip (`L`), per-slide bullet notes (`SlideNotesBar`), and Manual/Auto AI note-taking toggle | Done 2026-12-09 (`docs/phase4_notes.md`) |
| Phase 4b: lecture length presets (short/medium/long), two-step parallel planning, recap quizzes at chapter ends and breakpoints (MCQ + open-ended, new situations), professor-planned lecture authoring (why / prerequisites / objectives, per-slide HTML+SVG+MathML, browser render + audit + vision review + repair, background generation), professor-framed outline for uploaded decks, teaching notes in tutor context | Done 2026-12-10 (`docs/phase4b_notes.md`) |
| Phase 5 (v2): numbers computed by code, slide quality log + fresh second attempt, saved plan + Redo slide, open the lecture once the first slides are ready, mid-session extra slides (5a), spaced-repetition review cards + Anki export, lecture quality suite (15 topics) | Built 2026-12-12, **not yet run with the real models** (`docs/phase5_notes.md`) |
| Phase 6: redesign (three layouts, settings and presets, quiz cards in the conversation, opening questions, hint ladder, command palette, wrap-up), free-tier resilience, new slide design, hosted demo | Built 2026-12-25; one real lesson and one real lecture build run on the free tier (`docs/phase6_notes.md`) |
| Phase 7: motion system, type and hand-drawn marks, QA pass over every flow | Done 2026-12-25 (`docs/phase7_notes.md`) |
| Phase 8: live slides from a spec, knowledge map (7A below), fewer words | Done 2026-12-25 (`docs/phase8_notes.md`) |
| Phase 9: skill trees, swapped seats, offline lectures | Done 2026-12-25 (`docs/phase9_notes.md`) |
| Phase 10: folders, the map in 2D and 3D with the trees on it, and trees that can be edited, practised and grown past their goal | Done 2026-12-29 (`docs/phase10_notes.md`) |
| Phase 11 (branch `utilitarian`): a second look to compare, with a look that can be taken apart in the settings | Done 2026-12-29 (`docs/phase11_notes.md`) |
| Real API | Every model path verified with real calls (`scripts/live_check.py` 11/11; diagrams rendered in Chrome and checked) |
| Full session in the real UI with the real API | **Not yet: the one-shot test (`docs/test_plan.md`)** |
| Spec validation gate (two 30-minute sessions, 48-hour recall) | Not yet |

Offline checks: **513 backend tests**, **7/7 mock evals**, **9/9 mutants**, **94 frontend tests**, **19/19 UI smoke checks**.

### Models (see `.env.example`; policy: newest stable model per role)

Cheap is the default: without `--expensive`, every text role runs on `gemini-3.5-flash-lite`, or on the free tier when `GEMINI_API_KEY_FREE` is set (free mode keeps each role's model unless it has no free tier).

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

---

## Track 0 — Now: live test, validation & tuning

1. **One-shot test** (`docs/test_plan.md`, ~45 minutes with real `GEMINI_API_KEY`). Fix anything found during real voice/PDF/annotation flow.
2. **Validation gate.** Two real 30-minute study sessions on a difficult deck plus a 48-hour recall check. Inspect `/api/projects/{id}/usage` to verify per-session cost and first-audio latency.
3. **Empirical tuning:**
   - `TEACHER_FAST_THINKING_LEVEL` (`low` vs `medium`) if explanations feel shallow on dense math decks.
   - `deep_grader` (`gemini-4-neon` vs `gemini-4-hydrogen`) and `evals --mode live` (`f7` grading consistency).
   - `NOTES_EVERY_TURNS` cadence for inline Scribe diagrams vs. turn cost.
   - Explicit prompt caching on teacher system context if input tokens dominate `/usage` bills.

---

## Track 1 — Phase 5: Retention Engine (Spaced Repetition, Practice Studio & Export)

_Goal: Close the 48-hour retention loop after the first lecture finishes._

### 5A. Spaced Repetition & Forgetting Curve (FSRS / SM-2 Lite)
- **What:** Schedule subtopic reviews over time rather than treating `score >= 80` as permanent mastery.
- **Data:** Extend `ConceptMastery` (`backend/state/models.py`, additive JSON) with `last_reviewed_at`, `stability_days`, and `next_review_at`. Add pure scheduler rules in `backend/curriculum/spaced.py`.
- **API & UI:** Add `GET /api/review/due` returning due concepts grouped by deck; surface a **"Due today"** filter pill in `Sidebar.tsx` and launch a 5-minute voice **Daily Recall Sprint** across overdue subtopics.
- **Non-goal:** Do not introduce separate user preferences or push notifications; reuse the browser session.

### 5B. Adaptive Practice Studio & Timed Exam Mode
- **What:** Faster focused practice alongside full chapter checkpoints, plus exam-pressure simulation.
- **API & Curriculum:** Add `kind="drill"` ("5-minute weak-spot drill") generated strictly from subtopics `< 70%` and open misconceptions; add optional `time_limit_minutes` on final exams (`AssignmentPanel.tsx` countdown banner).
- **New item widgets (`backend/curriculum/models.py`, `grading.py`, `frontend/src/components/assignment/ItemWidgets.tsx`):**
  1. **Diagnostic MCQ** — each distractor maps to a named misconception logged automatically on wrong selection.
  2. **Multi-step derivation** — structured intermediate steps graded with partial credit and per-step feedback.

### 5C. Study Pack Export (Markdown, Anki TSV & Printable Sheet)
- **What:** Export a project's takeaways, inline visuals, and weak-spot flashcards for offline review.
- **API:** `GET /api/projects/{project_id}/export?format=markdown|anki_tsv|html_print` compiling `notes_markdown`, inline SVG/Mermaid visuals, web `citations`, and Q/A cards synthesized from weak subtopics + misconceptions.
- **Deps:** Zero heavy PDF-export dependencies; browser Print-to-PDF handles `html_print`.

---

## Track 2 — Phase 6: Deeper Visual Grounding & Multi-Source Ingestion

_Goal: Make slide pointing pixel-accurate and accept any study artifact (images, URLs, rough notes)._

### 6A. PDF Text-Span Bounding Boxes & Selection Prompting
- **What:** Eliminate guessing coordinates in `annotate_slide` and let students select slide text directly.
- **Backend (`backend/ingestion/pdf.py`, `slides.py`):** Extract normalized `0..1000` line/block bounding boxes via `pypdfium2` during PDF ingestion and inject compact `[box_id: label (x, y, x2, y2)]` anchors into `TurnContext`.
- **Frontend (`SlideViewer.tsx`, `SlideAnnotator.tsx`):** Highlight selectable text spans on hover/drag so clicking/selecting sends *"Explain `<selected phrase>` on slide N"* or clips a quote directly into Notes.

### 6B. Photo / Web / Lecture Ingestion & In-App Slide Editing
- **What:** Support study inputs beyond PDFs, PPTX, prompts, and Markdown notes.
- **Ingestion (`backend/authoring/`, `api/projects.py`):**
  - Photo/screenshot of handwritten whiteboard or textbook pages → Vision extraction (`qa_vision`) → clean generated slide deck + extracted reference image crop.
  - Web article / arXiv / transcript URL → clean section extraction → generated deck + pre-built syllabus.
- **Slide Editing (`study/SlideMenu.tsx` + `POST /api/projects/{id}/slides/insert`):** Edit generated slides (their authored HTML is stored per slide, so an edit re-renders through `authoring/render.py`), reorder/delete slides, or ask the tutor to synthesize an extra worked-example slide mid-session.

### 6C. Optional Web Image Search Fallback
- **What:** Parallel textbook/paper reference figure search inside `workers/visual.py`.
- **Behavior:** Enabled only when an optional image-search key (Brave or Serper) is present behind a clean `ImageSearchProvider` interface; results pass through `qa_vision` and carry clickable attribution links.

---

## Track 3 — Phase 7: Cross-Topic Knowledge Graph & Longitudinal Analytics

_Goal: Turn isolated slide decks into a cumulative personal curriculum._

### 7A. Cross-Topic Knowledge Graph (done, `docs/phase8_notes.md`)
- **What:** Connect shared concepts across decks (e.g., *Softmax* in Transformers ↔ *Log-Sum-Exp* in Convex Optimization).
- **Schema & Workers:** Add a nullable/additive `concept_links` table (carrying `user_id`) and a post-syllabus background linker (`workers/graph.py`) that links matching subtopics across the user's projects.
- **UI & Tutor:** Add a collapsible **"Knowledge Map"** modal/view from the home screen colored by mastery tier (`strong`/`mid`/`weak`), and inject mastered prerequisites from sibling decks into `TurnContext` so the professor builds cross-course analogies.

### 7B. Longitudinal Learning Analytics
- **What:** Complement per-session cost/latency telemetry with learning velocity metrics.
- **Metrics:** Session-over-session readiness deltas, misconception half-life (logged → resolved time), checkpoint score trends, and study streaks computed from `ProjectState` + `turn_metrics` (surfaced in a compact Studio Stats sheet without adding to the lesson screen).

---

## Track 4 — Later: Infrastructure, Live Audio & Cloud Hardening

- **Alembic migrations:** Introduce Alembic before any non-additive SQLite/Postgres column change (`init_db` only adds missing columns and tables).
- **Model churn playbook:** Retired model IDs can be silently re-routed (e.g., Argon retires 2026-12-15). On every model change: pin explicit IDs in `.env.example`, update `telemetry/pricing.py`, and run `scripts/live_check.py` plus `evals --mode live`.
- **Excalidraw fonts:** self-hosted since 2026-12-25 (`scripts/copy-vad-assets.mjs`), except Xiaolai (Chinese, 12 MB), which still loads from a CDN when Chinese text is drawn.
- **Slide regeneration ahead of the student:** slides are planned once. Rewriting the next two or three from what the student just got wrong is the largest remaining step towards a personal lecture.
- **Gemini 4 Live speech-to-speech branch spike:** Compare native bidirectional audio (~0.39 s first audio, ~$0.023/min) on a feature branch against the deterministic modular pipeline (`STT -> 2-step probe -> TTS`), explicitly verifying whether `[user interrupted]` truncation, anti-loop breaker enforcement, and synchronous `annotate_slide` timing hold cleanly.
- **Multi-user SaaS & cloud deployment:** All tables already carry `user_id` and assets go through `StorageBackend`. Productionizing requires auth middleware replacing `USER_ID = "local"`, PostgreSQL `DATABASE_URL`, `S3StorageBackend` (S3/R2), Redis/ARQ backing `JobRegistry` across workers, and per-user quota/billing enforcement.
