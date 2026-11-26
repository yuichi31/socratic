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
uv run python evals/mutants.py                     # prove the mock evals still catch planted bugs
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
| `backend/agents/teacher.py` | `TeacherAgent`: runs one turn (assessment phase, then reply phase) |
| `backend/agents/policy.py` | Anti-loop circuit breaker and mode switching (pure rules, no I/O) |
| `backend/agents/context.py` | System prompt, current-turn message, whiteboard attachment rule |
| `backend/agents/directives.py`, `tools.py` | Per-mode directive texts; tool schemas and execution |
| `evals/fixtures/` | 5 fixtures, one per file, each with mock (structural) and live (rubric) checks |
| `evals/harness.py` | Fixture contract and `EvalContext`; `checks.py`, `images.py`, `judge.py` hold the helpers |
| `evals/mutants.py` | Mutation check: plants known bugs and confirms a fixture fails for each |

## Adding things

- **A provider** (OpenAI, Anthropic, ...): subclass `BaseLLMProvider` in `backend/llm/providers/`, keep every part's `provider_metadata` round-tripping, register it in `ModelRouter._provider`, and add translation tests like `tests/test_gemini_provider.py`.
- **A tool**: add an argument model and description in `backend/agents/tools.py`, and put the name in `SYNC_TOOLS` or `ASYNC_TOOLS`. Async tools must only dispatch.
- **A tutor rule**: change `backend/agents/policy.py`, plus its directive in `directives.py` if it needs one, and test it in `tests/test_teacher.py`.
- **An eval fixture**: copy an `evals/fixtures/fN_*.py`, add it to `ALL_FIXTURES`, and add a mutant in `evals/mutants.py` that your fixture catches.

Where Phase 0 fills gaps in the spec: `docs/phase0_notes.md`.
