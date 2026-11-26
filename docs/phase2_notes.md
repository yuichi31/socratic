# Phase 2: retention engine, implementation notes

## What was built

- **Course outline** (`backend/curriculum/syllabus.py`):
  - `scribe_fast` proposes chapters from the slide text: title, slide span, one-line summary and key terms.
  - `normalize_chapters` then repairs the spans in code, so the outline always covers every slide exactly once, in order, whatever the model returned.
  - Key terms bias speech recognition for the current chapter (`custom_vocabulary`).
- **Depth calibration**, which works two ways and ends in the same rule (`progress.apply_calibration`):
  - **By voice:** `CALIBRATE` asks at most two questions, then calls the new `set_calibration` tool; the mode switches to `EXPLAIN` in that same turn.
  - **By clicking:** the Course tab has depth chips and an optional "what you already know" field.
  - Each chapter's depth can be changed any time, by the student (chips) or by the tutor (`update_syllabus_depth`).
- **Chapter checkpoints** (`assignments.py`):
  - `deep_grader` writes 3 to 5 items of rising difficulty: at least one short answer and one fill-in-the-blank, plus a whiteboard challenge when the chapter has something worth drawing.
  - Items target the chapter's logged misconceptions and avoid repeating earlier questions.
  - Malformed items are dropped by validation (for example, a blank count that doesn't match the template), and the required mix is checked in code.
- **Instant grading** (`grading.py`):

  | Item | How it's graded |
  |---|---|
  | Fill-in-the-blank | Exact rules: normalised text, numbers compared as numbers, code compared ignoring whitespace. Instant and free. |
  | Short answer | `deep_grader`, against the item's rubric |
  | Whiteboard challenge | `qa_vision`, on the sketch PNG |
  | Teach-back | `deep_grader`, on the transcript plus the PNG |

  - **Verdict:** comes from the score through fixed thresholds in code (correct ≥ 0.8, partial ≥ 0.4), not from the model.
  - **Empty answers:** marked incorrect with no model call.
  - **Misconceptions:** when the grader names a specific wrong belief, it is logged to `ProjectState`.
  - **Mastery:** a checkpoint at or above 0.8 masters the chapter, and a later lower score never un-masters it.
- **Debrief:** after grading, the browser immediately sends `debrief`. The tutor switches to `ASSIGNMENT_DEBRIEF`, and its context lists the exact mistakes, worst first: question, the student's answer, and the grader's feedback. The app opens the turn itself, so the student doesn't have to say anything.
- **Final exam** (`generate_exam`):
  - Unlocks when every chapter is mastered; "Take it anyway" overrides that.
  - Contents: one question per logged misconception (up to 3), cross-chapter synthesis questions, and exactly one teach-back last.
  - **Teach-back:** the student records a spoken explanation while drawing on a blank whiteboard. The browser's VAD mic is switched off during the recording, so it isn't sent to the tutor. The recording is transcribed with STT, biased with all the deck's key terms, and graded together with the drawing.
- **Frontend:**
  - The right pane now has tabs: Conversation, Course and the open checkpoint or exam.
  - One assignment renderer with a widget per item kind (`WIDGETS` in `ItemWidgets.tsx`).
  - The slide is hidden while a sketch or teach-back item has focus.
  - Excalidraw is now one shared `WhiteboardCanvas`, used by the drawer, whiteboard challenges and teach-backs.

## Decisions

1. **One flat item model with a `kind` field**, instead of a class per kind, keeps the stored JSON and the API simple. Per-kind rules live in its validator.
2. **Answers and rubrics never reach the browser before grading.** `Assignment.public()` strips them, and they are revealed only once the assignment is graded.
3. **Every write to a project goes through `StateManager.update_project`** (load the stored copy, change it, save). The voice session holds its own copy of the project. Before this, a tool call saved that whole copy back and could silently undo a REST change made meanwhile, such as grading. Tools now apply their change to the stored project and refresh the in-memory copy, and the voice session reloads the project at the start of each turn.
4. **"Verbal Teach-Back mode" is the exam's teach-back item,** not a separate tutor mode. The spec describes it as the exam's spoken plus blank-whiteboard challenge.
5. **Checkpoints are available at any time.** On a chapter's last slide the button is highlighted ("Chapter checkpoint ready") rather than the checkpoint being locked until then.
6. **New column `projects.baseline`.** `init_db` now adds missing columns to an existing database (additive only). Switch to Alembic before renames, type changes or real users.
7. **Structured output** (`backend/llm/structured.py`) uses hand-written flat JSON schemas plus Pydantic validation, with one retry that tells the model what was wrong.

## Bug found and fixed along the way

`evals/mutants.py` could leave a planted bug live after "restoring" the file. Python caches compiled modules as `.pyc` and checks them by mtime and size. A mutant of the same length, such as `BREAKER_THRESHOLD = 3` vs `2`, restored within the same second, kept running from the cache. Mutants now run with bytecode writing disabled.

## Not verified yet (needs GEMINI_API_KEY)

- **Real outline, question and grading quality.** All of it is tested offline with a scripted model. Add live evals for grading consistency, for example grading the same answer twice and comparing scores, once the key is in.
- **Teach-back audio through real STT:** `audio/webm` from the browser's MediaRecorder is a format Google documents as supported.
- **Spec gate:** Phase 1's two real study sessions haven't happened yet. Do them before Phase 3.
