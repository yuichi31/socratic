# Phase 9 notes: skill trees, swapped seats, lectures to take along

Built 2026-12-25 on top of phase 8. Each new thing on the screen can be switched off in Settings → Tools.

## Skill trees

A goal ("train a small GPT and know why every part is there") becomes 8 to 15 skills that rest on each other. `backend/skills/`, `api/skills.py`, screen in `frontend/src/tree`.

* **The model only proposes** (`planner.py`: one `deep_grader` call). `tree.py` makes the plan hold: skills named twice are merged, circles are broken where a need points forward, needs that follow from other needs are dropped, and everything leads to one goal. 40 random plans are tested.
* **What the student has is never stored**, it is worked out on every read (`standing.py`) from three kinds of evidence: a passed test of the skill (solid), answers given in any lecture about its ideas (the knowledge map's `same_concept`), and placement questions (good enough to build on, not proof). Evidence travels down: who passes backpropagation has the chain rule. A failed test is not talked over by older answers.
* **Placement** (`placement.py`) asks the question that settles the most whichever way it goes, like halving a list. On 120 random trees of 10 to 16 skills it needs about 5 questions, at most 6, and gets over 95% of the skills right for a student who answers perfectly. Real students guess, so a placed skill only counts as "getting there".
* **Nothing is locked.** A skill whose needs are missing says what comes first and can be learned anyway.
* **A lecture for a skill** is built by the usual route (`POST /api/projects/generate` with `skill`). The server fills in the topic, what later skills cover (so it stays out of them), what the student has, and what went wrong in their last test. It is always short. At the end: "Test me on it".
* A test's answers also count in the skill's own lecture, and so on the knowledge map.
* "Change the tree" plans it again with the student's words; skills that stay keep their progress.
* **Drawing** (`grow.ts`): rows from the ground up, waypoints for long branches, fewest crossings, then places solved exactly row by row. Deterministic; tested for overlapping names on 30 trees. Branches are thicker where more grows out of them. A branch grows once both ends are yours, leaves come when a skill is solid, the goal flowers at the end. Panning and zooming is shared with the map (`ui/usePanZoom.ts`).

## Swapped seats

"Teach it to Pip" (`T`, or after a correct quiz card): the student teaches, the app plays a pupil. `backend/agents/pupil.py`, `on_pupil` in `voice/session.py`, `study/Pupil.tsx`.

* Pip comes in with a wrong idea: one this student had, if there is one, otherwise a usual one from the chapter's plan. A bare "no" doesn't change its mind, a reason does.
* Pip then sits three questions, written while the student was teaching. **Every answer has to quote the student**; a quote they never said is thrown out in code (`_was_said`) and the answer becomes "We didn't get to that", so the model's own knowledge can't help. A right answer that rests on nothing the student said scores nothing.
* Pip's mark is the student's: it counts for the concept, and a wrong idea that was theirs is settled when Pip drops it.
* Turns run through the same pipeline as the tutor's, so it works by voice too, with a voice of its own. Nothing Pip says reaches the notes.

## A lecture to take along

Download → "The lecture, to use offline": one HTML file (about 1.5 MB) with live slides, what the tutor would have said, the check questions with their answers, multiple-choice questions from the lesson, notes, and reading aloud where the device has a voice. It loads nothing. `backend/authoring/offline.py` writes the data into the player that `npm run build` makes in `frontend/dist/offline`. It replaces the old "all slides" HTML export.

## Smaller things

* **Notes no longer repeat themselves.** One slide had 23 automatic notes that said five things. A note that shares half its words with an earlier one is dropped, and six fill a slide (`progress.same_note`).
* The map shows what you used to think, struck out, once a wrong idea is put right.
* A lesson opened from the map or a tree leads back there.
* `.gitignore` had `data/`, which kept `frontend/demo/data` out of the repo, so a fresh clone couldn't build the frontend. It is `/data/` now.
* New dependency: `@fontsource-variable/shantell-sans` (Pip's handwriting). Run `npm ci` in `frontend/` once.

## Checked

662 backend tests, 152 frontend tests, types, all builds, mock evals 7/7, mutants 9/9, `scripts/ui_smoke.py` 19/19, axe-core on every new screen in light and dark, keyboard only, 390 px, reduced motion, and a fresh clone that builds. The flows were walked in the real app with a scripted model: goal, tree, placement, test (passed and failed), lecture for a skill and back, changing the tree, teaching Pip and its quiz. The offline file was opened with the network off.

Not checked: the prompts for the tree, the placement questions, Pip and its quiz against the real Gemini models, and Pip's voice.
