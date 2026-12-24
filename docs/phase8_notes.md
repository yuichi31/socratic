# Phase 8 notes: live slides, the knowledge map, fewer words

Built 2026-12-25 on top of phase 7. Roadmap item 7A is done.

## Slides are data now

The author model used to write HTML and SVG for every slide. It drew badly (guessed coordinates, overlapping labels, numbers that disagreed from slide to slide) and what it drew was dead. It now writes a short JSON **spec** (`backend/authoring/spec.py`): a headline, one figure out of 18 kinds, up to two notes, a question, and the quantities and formulas behind it. No coordinates, no colours beyond a tone name. A **slide engine** (`frontend/src/slides`) draws it.

* **One drawing, two places.** The engine draws the slide in the lesson, and the same code (built into `backend/authoring/engine/` by `npm run build:slides`) draws it in headless Chrome for the PNG, the PDF and the check. Run that build after any change in `frontend/src/slides`; a test compares the hash. This replaces the "no layout templates" rule of phase 4b: composition per slide is what the small models were worst at.
* **Numbers are computed** from formulas in the spec (`<<price(r)|$0>>`), through a small safe expression language (`formula.ts`), and a lecture has one worked `example` that its slides share. One old bond lecture gave three different prices for the same bond.
* **Live in the lesson.** Values with a range get a slider, points on a curve can be dragged, and a curve can be **guessed first**: the axes stay, the student draws, and the real curve appears with the gap shaded. The tutor is told what was drawn or moved (`guess`, `explored` messages), and can move values itself (`move_slide_value`). "Show me 10%" moves the slider before the model answers (`policy.asked_value`).
* **Marks land on what they are about.** The tutor names a part of the slide and `agents/pointing.py` supplies the place, from the list the renderer measured.
* Section openers and the overview are drawn from the plan, without a model call. A slide whose author fails falls back to the plan's points.

## Knowledge map

`backend/knowledge/`: every topic's concepts on one map, with how well each is known. Where topics meet:

* **Same idea, other name** (`names.py`): rules, no model. Scored by `evals/concept_links.py` on pairs written beforehand; a wrong merge misreports what a student knows, so precision counts more. Held-out pairs: recall 0.03 for plain matching, 0.93 now, precision 1.00.
* **Links a rule can't see** (`linker.py`): one model call finds candidates (needs / like / same), two more judge them, the second with the pair turned round. An answer that changes with the order is dropped. `evals/concept_links.py --live` scores it on two sets of made-up topics:

| Version | Model | Tune: precision, recall | Held out: precision, recall |
|---|---|---|---|
| one call | 3.5 flash-lite | 0.86, 0.83 | 0.67, 0.67 |
| find, then check | 3.5 flash-lite | 1.00, 1.00 | 0.89, 0.78 |
| find, then check | 3.1 flash-lite | 0.32, 0.83 | 0.63, 0.67 |
| find, then check twice (now) | 3.1 flash-lite | 0.60, 0.67 | 0.79, 0.67 |

  One run each, so differences of a link or two mean little. The current version hasn't been scored on 3.5 flash-lite: its free allowance was used up.
* The tutor hears about related ideas from other topics (`graph.elsewhere`), and the planner of a new lecture gets the student's record (`graph.record`).
* Screen: `frontend/src/map`. The layout is our own (`arrange.ts`), deterministic and tested for overlapping labels. From far away only topics are named.
* A concept belongs to its chapter's outline. A tutor's or quick check's stray name no longer becomes a new one (`progress.record_concept_evidence`).

## Fewer words

* Limits in the tutor's directives went from 45-55 words to 25-40, with an example of the right length, and the limit is repeated next to the request. With `gemini-3.1-flash-lite`, the average explanation went from 59 words (limits alone) to 44 (example and repeated limit). It still goes over.
* Settings lost most of their explanations; labels say it. Notes, quiz questions, feedback and plans have word limits.
* A question or a request instead of an answer is no longer marked wrong (`not_an_answer`, the `REPLY` directive), and "just tell me" does what the button does.

## Small models, on the free tier

* When the stand-in's daily allowance is gone too, the next one takes over (`FREE_STAND_INS`, default `gemini-3.1-flash-lite`).
* Things small models do in a spoken reply are cleaned up in `teacher.py`: stage directions, a tool call written as text (it is made), sentences repeated after a tool call, planning sent as the reply (dropped and asked for again).

## Checked

592 backend tests, 117 frontend tests, types, all builds, mock evals 7/7, mutants 9/9, `scripts/ui_smoke.py` 19/19, axe-core on the new screens in light and dark (nothing left in the app), 390 px and 1366 px. Decks and progress from before this phase open as they did: their slides are pictures. With the real free models: five lectures built (7 to 19 slides, about 2 minutes each), 21 explanations, a drawn guess, a wrong answer, "show me 10%", moving the slider and asking why, quiz cards, and the linker.

Not checked: the voice in the new screens and a real microphone (the free speech allowance was used up), and the paid models.
