# Phase 10 notes: a fuller skill tree, folders, and a map to play with

Built 2026-12-29 on top of phase 9.

## Skill trees do more than keep score

* **Anything can be started from the tree.** Every skill has **Learn it**, **Test me**, and once it has a lecture, **Carry on**. **New** starts a lecture or another tree on any topic from there, or adds the topic to this tree. "Add a skill or a topic" takes the student's own words; the model (`planner.place_skill`) says what it rests on and what rests on it, and `tree.graft` keeps the result one sound tree.
* **Practice** mixes questions across the skills they have (`practice.py` picks, `planner.write_practice` writes): what is fading first, then what is shaky, then what was only placed or claimed. Mixed on purpose, so working out which idea is meant is part of it. Three right answers in a row on different rounds make a skill solid without a test; one wrong answer takes the shine off until the next right one.
* **Skills fade.** `standing.py`: a skill stays fresh for 10 days after it was last shown, 2.2 times longer for every day it went well, up to 180. Using it (a skill that rests on it) keeps it fresh. A fading skill is still theirs; its leaves turn and practice asks about it first. Nothing is stored for this but the dates of answers.
* **Go past the goal**: three goals this tree could lead on to, or one of their own. The old goal becomes a skill on the way (`planner.grow_on`), and nothing learned is lost.
* **Theirs to change**: rename a tree or a skill, say "I already know this" (counts like a placement answer), attach a topic they already have to a skill, remove a skill (what rested on it rests on what it rested on). At most 32 skills.
* **The way there**: a skill that is far off lists what is missing on the way, in the order it can be learned.
* A new lecture proves nothing about its skill until something *in it* was answered. Before, an idea it shared with another topic was enough to mark the skill as under way.

## Folders

`backend/library/`, `api/folders.py`, `frontend/src/home/folders.tsx`. One level, a thing is in at most one, trees and topics alike. Drag a topic onto a folder or use its menu; a folder's page starts new things in that folder; a skill's lecture goes where its tree is. **Sort my topics for me** (from three loose ones) proposes, and nothing moves before the student says so. Deleting a folder leaves its contents. Folder colours carry over to the map.

The home screen is one list now, topics and trees by when they were last worked on, with the last one on top.

## The map

`frontend/src/map/`. The old map was a graph with a physics layout: every topic looked the same and there was nothing to do but click.

* **An idea has a place.** Topics are islands, folders the shallows around them. Land rises where an idea is growing or solid, so what is known well can be seen from far away. Shared ideas stand between their topics. The layout (`land.ts`) is deterministic: the same knowledge is the same map every time.
* **2D and 3D are one map.** One number, the tilt, goes from lying flat to standing up; the same drawing code does both, on a canvas, without a 3D library. In 3D, drag to turn it, pull an idea and its neighbours follow. **Freeze** holds the angle, also for the next visit; dragging then moves the map.
* **The trees grow on it.** A skill tree stands on its own land and is tied to the ideas it covers. An idea leads to the skills it belongs to and back, a skill's ideas lead to the map, and both show the same panel, so everything that can be done to a skill can be done from either side.
* What is picked is part of the address, so Back returns to the same idea or skill.
* The canvas has a list of everything on it for the keyboard and screen readers; names appear by how useful they are and only where they fit.
* It draws only while something moves, and keeps still when motion is turned off.

## Also

* On the free tier, a model that is overloaded twice gives way to its stand-in for five minutes (`llm/router.py`); before, each call waited out its retries.
* Pip counts as having changed its mind when its first answer is at least partly right.
* A flow whose boxes are too wide for a title slide is drawn smaller instead of running off the edge.
* The hosted demo writes lectures on any topic, live, with the app's own slide rules (`frontend/demo/author.ts`), and keeps what you did in the browser.

## Checked

687 backend tests, 170 frontend tests, types, all builds, mock evals 7/7, mutants 9/9, `scripts/ui_smoke.py` 21/21, axe-core on home, folders, the map, trees, practice and every new dialog in light and dark (nothing left in the app), keyboard only, 390 px with touch (drag and pinch), reduced motion. The layout is tested on random sets of topics: every idea on its own island, islands apart, names with room. The flows were walked in the real app with a scripted model and in the demo with a scripted Claude, refused and rate-limited replies included.

With the real models (Gemini's free tier, on the small stand-in model, as the main one was overloaded that night): planning a tree, placement, tests and grading, adding a skill, goals ahead, growing past the goal, practice, sorting into folders, and Pip. One practice question came back with a wrong answer marked right, which is that model's level, not the prompt's.

Not checked: the main model on the new prompts, Pip's voice, and Claude's live replies and lectures on the published demo page.
