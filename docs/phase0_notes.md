# Phase 0: implementation notes and decisions

These are the places where the code fills a gap in `project_spec.md` or departs from it slightly. Update the spec if you want to keep any of these.

## Decisions the spec didn't make

1. **How the tutor enters and leaves `SOCRATIC_PROBE`.** The spec defines the probe loop but not what starts it. Rule (`next_mode_after_reply`):
   - **EXPLAIN ↔ SOCRATIC_PROBE:** the mode flips on whether one of the reply's last two sentences is a question.
   - **After `PROBE_NARROW`:** the probe continues whatever the wording. Otherwise a reply that trails off after its question ("…? Take your time.") would reset the counter and the breaker would never fire.
   - **App-controlled modes:** `CALIBRATE`, `WHITEBOARD_CRITIQUE` and `ASSIGNMENT_DEBRIEF` are only entered or left by the app (UI events).
   - **Revisit later:** an explicit `ask_question` tool would be more robust than reading punctuation.
2. **`correct` assessment:** resets `probe_attempts` and replies under a `CONFIRM` directive. The question rule then decides between EXPLAIN and SOCRATIC_PROBE.
3. **The reply phase can take several model calls.** If the model calls tools, they run and the model is called again, at most `MAX_REPLY_STEPS = 4` times. This lets it keep talking after dispatching an async job; Gemini usually expects to receive the function response before it speaks.
4. **Text from step 1 is never spoken.** Anything the model writes in the forced assessment step was produced before the assessment existed. It stays in history (it may carry a thought signature) but is never added to `reply_text`.
5. **Stored history keeps no image bytes**, not even for the latest turn. Each turn attaches fresh slide and whiteboard bytes; history only keeps placeholders such as `[slide 6 (removed)]`.
6. **Pending events are delivered once.** Events in `pending_events` at the start of a turn go into that turn's context and are then removed. Events added during the turn (such as a dispatch notice) wait for the next turn.
7. **`slide_index` is 0-based.** The context shows both the human slide number and the `slide_index` the tools expect.

## Small departures

- **Canonical message schemas live in `backend/llm/schemas.py` and were built in pass 1**, because `SessionState.recent_turns` stores canonical messages. `TurnRecord` is an alias of `CanonicalMessage`, plus a `turn_id`.
- **`run_teacher_turn(...)` has two extra keyword arguments:** `router` and `jobs`, which it depends on. It also takes an optional `slide_text` so the model gets the slide's extracted text as well as the image.
- **Model fields in `Settings` default to `None`.** A role with no model configured fails loudly. `.env.example` has suggested model IDs; check them against Google's model list before relying on them.

## Verified offline

- **Mutation check** (`uv run python evals/mutants.py`): seven deliberate bugs were planted one at a time, and the mock evals caught every one:
  - no forced assessment
  - the breaker firing a turn late
  - the whiteboard not re-attached in critique mode
  - a breaker threshold of 3
  - the assessment tool left in the reply phase
  - the interruption marker dropped
  - an async tool run inline
- **Live eval code path:** it runs offline against a scripted judge (`tests/test_evals_mock.py::test_live_checks_are_wired`). Real Gemini behaviour has **not** been checked yet; run `--mode live` with a key.
