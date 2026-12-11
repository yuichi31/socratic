# Phase 5 (v2) notes: reliable lectures, faster start, extra slides, and review cards

Built 2026-12-12 on top of `d7c7e57` (Phase 4b plus the export and 80/20-pacing work). Haiku agents implemented each workstream from a written spec on its own branch, and every branch was reviewed and merged by hand.

**Not yet run against the real models:** this whole phase was built while the laptop workspace was unavailable, in an environment with no Gemini access.
- Everything is covered by offline tests (MockProvider, fake and real headless Chrome).
- The first real run is the quality suite below, and test-plan sections 3 and 14.

## What was built

| Area | Where | What it does |
|---|---|---|
| Numbers computed by code | `llm/providers/*` (`code_execution` flag, `ModelResponse.code_runs`), `authoring/compute.py`, `author.py`, `slide_build.py` | Before a numeric slide is drawn, one call on the `author` role with Gemini's code execution tool computes every quantity and the plot data (≥ 24 points per series). The reply ends in a ```json block that is parsed into `SlideFacts`. <br>**Who gets the numbers:** the author, the repair and the fresh attempt get them as "VERIFIED NUMBERS … use exactly these", with plot data downsampled to 40 points and an instruction to map them linearly into the SVG. The review is asked to flag any number that contradicts them. <br>**Which slides:** worked examples, derivations, practice, applications and comparisons, plus any slide whose plan has numbers or a plot. Never orientation slides. <br>**On failure** the slide is drawn without the numbers; a slide never fails because of this step. |
| Quality log | `authoring/quality.py`, `slide_quality` table, `GET /api/projects/{id}/quality` | Every slide records attempts, first and final measured issues, review problems, repaired / fresh / fallback, coverage, time, and whether its numbers were computed. `deck_summary` gives the rates: clean first pass, clean final, repaired, fresh, fallbacks, computed. |
| Second (fresh) attempt | `authoring/slide_build.py` (moved out of `pipeline.py`) | The repaired version is reviewed again. If it still has measured issues or fails review, the author gets one fresh call that names the problems and asks for a different composition. The best version ships, by (measured issues, review problems). There are at most 3 author-role calls per slide. A failed review that lists no problems now counts as a problem. |
| Saved plan + Redo slide | `authoring/persist.py` (`plan.json`), `api/authoring.py`, `RedoSlideControl.tsx` | The plan is stored with the deck. `POST /api/projects/{id}/slides/{i}/redo` (optional "what should change?") rebuilds one slide in the background, avoiding its recorded problems. It replaces the PNG, HTML, teaching notes and quality row, and rebuilds the PDF. Decks built before v2 have no plan, so the endpoint returns 409 for them. |
| Start in about a minute | `pipeline.build_deck(on_plan, on_slide)`, `persist` (`begin_deck` / `save_built_slide` / `finish_deck`), `tracker` (`ready`, `ready_slides`, `active_for`), `api/projects.py`, `progressive.ts`, `BuildStatusLine.tsx` | The project is created right after planning, and each slide is saved as it finishes. The generation turns `ready` once slides 0–2 are saved, and the lecture opens; the rest builds while the professor teaches. <br>**In the study view:** unbuilt slides show a placeholder, and moving onto one waits ("still being drawn"), then continues by itself with auto-flip on. The sidebar shows "Building n/N". <br>**On failure** after some slides are saved, the project is kept with a "use Redo slide for the rest" message, and Redo works on slides that were never built. |
| Extra slides mid-session | tool `make_slide`, `workers/extra_slide.py`, `authoring/extra_slides.py`, `authoring/extras.py`, `api/extras.py`, protocol `extra_slide` / `view_extra`, `AddSlideControl.tsx` | "Show me another worked example" makes a fully built slide (plan → numbers → author → render → review → repair) in the background. It is shown as **5a, 5b** after its parent slide (`ProjectState.extra_slides`), so no deck numbering changes. <br>**While it is open,** the tutor sees its PNG, text and notes. **"Add a slide…"** in the dock does the same over REST. <br>**Uploaded decks** work too: `plan_from_project` derives a plan from the slide text. The `make_slide` job timeout is 360 s, against the 180 s default. |
| Review cards (spaced repetition) | `curriculum/spaced.py` (SM-2 lite), `curriculum/review.py`, `curriculum/anki.py`, `api/review.py`, `review_cards` table, `ReviewSession.tsx`, `DeckReviewLinks.tsx`, Sidebar pill | Cards come from every slide's check question (front gives the chapter as context, never the slide's headline, which states the answer) and from every recap, checkpoint or exam item answered wrong. New cards are due the next day. <br>**Reviewing:** "Due today · N" in the sidebar opens a card-flip review (Space shows the answer, keys 1–4 rate it), with the next interval shown on each button. <br>**Anki export:** `GET /api/projects/{id}/export/anki.tsv`. |
| Lecture quality suite | `evals/deck_topics.json` (15 topics), `evals/deck_scoring.py`, `evals/deck_report.py`, `scripts/deck_eval.py` | Builds fixed topics end to end with the real models and scores each one out of 100. <br>**Score:** plan checks 30, clean final 35, clean first pass 15, no fallbacks 10, coverage 10. Time and cost are reported, not scored. <br>**Output:** `report.json`, `report.md` and an `index.html` gallery of every slide under `data/deck_eval/<timestamp>/`. |

## Decisions

1. **Extra slides are not inserted into the deck.** Inserting a slide would renumber the slide rows, PNG and HTML keys, chapter ranges, recap points, slide notes, diagrams, assignments and the session pointer. Attaching extras after a parent slide ("5a") gives the same teaching moment with none of that risk.
2. **Numbers by code are an upgrade, never a dependency.** The compute call uses no structured output: code execution returns prose plus a json block, and a strict parser takes the last block. It has unit tests, but the reply shape has not yet been checked against the live API.
3. **Readiness is a contiguous prefix.** Slides start in index order, so slides 0–2 finish first, and the student never lands on a gap at the start.
4. **Haiku implemented, Opus reviewed.** The review changed the following:
   - review cards no longer show the slide headline;
   - JSON that carries no numbers is now "no facts", not an empty fact set;
   - the compute step is wired into the slide build;
   - the merges were resolved (`Generation.kind` is one field: deck | slide | extra);
   - `make_slide` gets its own job timeout.

## Measured

Nothing live yet. Offline: **452 backend tests** (including the real-browser render test), **7/7 mock evals**, **9/9 mutants**, **52 frontend tests**, and type-check and build clean.

## First things to run on the laptop
1. `uv run python scripts/deck_eval.py --topics black-scholes-delta-hedging,bayes-medical-testing,btree-indexes`. It costs about 3 lectures of model calls, so start small, then run all 15. Open `index.html` and check the computed numbers (`computed` count in the report).
2. Test plan section 14 (v2 features) in the real app.
