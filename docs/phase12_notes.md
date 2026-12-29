# Phase 12 notes: sculptures

Branch `utilitarian`, 2026-12-29. Yunqi asked for "futuristic and cool, fun to use, 3 sigma out", then for polygons, for obsidian in the dark, and for the obsidian to let light through where it is thin. Still ruled out: the edgy cyber look, clutter, random spacing (phase 11's rules stand).

## The idea

What you don't know is rough stone. Every topic has a sculpture of its own, worked out from its title (`sculpt/forms.ts`). It starts as flat planes and is smooth as far up as you know it, with a line of honey between the two. Marble by day; at night obsidian, black glass with gold in its cracks, amber where it is thin or lit from behind. Socrates asks the questions; the goal of a skill tree is one of Plato's solids.

* A form is 160 slices of 192 radii, so any one can turn into any other (`slices.ts`, `figure.ts`). The planes are found by choosing nine heights that keep neck, base and shoulders readable (`planes.ts`).
* Drawn on the graphics card (`marble.ts`, `shaders.ts`), one context for all of them, copied to ordinary canvases. A browser that only pretends to have a card is given up on after a few slow frames and `paint.ts` takes over on a plain canvas.
* Settings: Sculptures, Stone, Opening. Without sculptures, home and lesson are as in phase 11.

## The way through the app

One loop: ask, take the lesson, see the stone get smoother, come back. Home is the hub. A skill tree is for a goal bigger than one lecture. *What you know* is for looking back. So:

* Home offers one thing to go on with, chosen in this order: something to fix, a lesson half done, the next skill of a tree, cards to go over (`home/next.ts`), and at most one other.
* "How do you like to learn?" is asked once, after the first question is typed and not before.
* The layout of a lesson moved from the header to the title's menu (keys 1, 2, 3 still work).
* Starting points ("Explain this slide", "Ask me something first") are offered in one place at a time.
* Cards are also on *What you know*, under "Worth another look".

## The number

`known_share` (`curriculum/progress.py`; `study/known.ts` in the browser): the mean over a topic's ideas, and an idea nobody asked about counts as not known. Before, only ideas already asked about counted, so one right answer could show 100%. A passed chapter test counts as it is. Chapter scores and mastery themselves are unchanged.

## The skill tree is a hill

Every level is a terrace, the skills stand on it on the side you come from, the goal is on the summit, and trails go up the steps (`tree/grove.ts` places, `tree/hill.ts` draws, `tree/scene.ts` is camera and hands). Only trails you have walked and the way on are drawn; pick a skill and the ones it rests on light up. The first look starts at the summit and pulls back. 2D is the drawing from phase 11.

A stacked version, levels as rings in the air, came first. The names lay on each other and nothing stood on anything.

## The map is a sculpture garden

Replaces islands, contour lines, pins and strings. A plot for every topic and tree, its sculpture in the middle, its ideas in a ring (`map/land.ts`). Plots lie near those they share ideas with and beside the rest of their folder. From straight above, a sculpture lies down into a flat shape that belongs to it, so 2D and 3D are still one drawing. How two ideas are connected shows when one of them is picked. An idea behind its sculpture is walked round to. Closing something goes back to where you were.

## Also

* Letters: Crisp (Instrument Sans, new default), Soft, Mono. One new package: `@fontsource-variable/instrument-sans` (OFL).
* Numbers in the margin (3a, 3b) are off unless switched on: without them a lesson's text starts at the sheet's edge like everything else.
* Changing screens: the new one opens in slats from the bottom, and the sculpture you picked travels.
* The outline uses the same signs and words for "how well known" as the rest of the app.
* The sketchpad is dark in the dark (`ui/useDark.ts`). What the tutor is sent is always on white.
* `#/` is home, and a link to a topic that is gone no longer breaks the demo.

## Not tested

The real models, voice, and frame rates on a real graphics card (here everything runs in software).
