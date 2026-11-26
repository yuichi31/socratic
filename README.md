# Socratic: AI voice tutor (backend, Phase 0)

Text-mode foundation for a voice-first Socratic tutor that teaches from your own slide decks. The spec is in `docs/project_spec.md`, and the rules for Claude Code are in `CLAUDE.md`.

## Setup

```bash
uv sync                     # Python >= 3.10; creates .venv and installs everything
cp .env.example .env        # then set GEMINI_API_KEY (only needed for live evals)
```

## Run

```bash
uv run pytest -v                                   # offline tests
uv run python evals/run_evals.py --mode mock -v    # offline structural evals (free)
uv run python evals/run_evals.py --mode live       # real Gemini + LLM judge (costs money)
uv run python evals/run_evals.py --mode live --only 5   # one fixture
```

## Layout

| Path | What it is |
|---|---|
| `backend/config.py` | Settings, with the role-to-model mapping (`TEACHER_FAST_MODEL`, ...) |
| `backend/storage/` | `StorageBackend` interface and `LocalDiskStorage` |
| `backend/db/` | SQLModel tables (`projects`, `slides`); every table has `user_id` |
| `backend/state/` | `ProjectState` / `SessionState` and `StateManager` (sessions, barge-in, close) |
| `backend/ingestion/` | PDF to PNG + text (pypdfium2), PPTX to PDF (LibreOffice) |
| `backend/llm/` | Canonical schemas, `ModelRouter`, providers (Gemini, Mock), history trimming |
| `backend/jobs/` | In-memory `JobRegistry` for async tools |
| `backend/agents/` | `TeacherAgent`: directives, tools, two-step probe turn, anti-loop breaker |
| `evals/` | 5 fixtures, each with mock (structural) and live (rubric) checks |

Where Phase 0 fills gaps in the spec: `docs/phase0_notes.md`.
