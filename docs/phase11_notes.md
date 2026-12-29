# Phase 11 notes: the second look

Branch `utilitarian`, built 2026-12-29 on top of phase 10, to compare with `redesign`. Same app, same server, same features; another way to look at it and move through it.

It has been through two versions. The first was hard: one-pixel lines, square boxes, dense rows. Yunqi disliked it ("the edgy Y2K kind of cyber look") and asked for modern, minimal, softer, more welcoming, a bit retro, and then for spacing that is intentional. What is here is the second. The plan of the first survives (home as a table of contents, references in the margin, every slide in one strip), and so does its look, as the ready-made look **Bench**.

## Where it comes from

Measured on sites people made by hand: spacing, borders, type sizes and transitions read from the pages themselves.

* **hacktron.ai**, his reference: warm paper and a deep coloured ink, nothing boxed, tone instead of borders, soft controls, one soft colour used rarely. What isn't taken: their colours, drawings and layout.
* **usgraphics.com**, **The Monospace Web**: few sizes, all from one step, and everything on them.
* **git.sr.ht**: a path as the title, rows with the numbers in narrow columns.
* **are.na**: a list may be a list.
* **linear.app**: a theme is a few numbers (base, accent, contrast), not a page of colours.

## The rules

1. **Space says what belongs together, and there are few sizes.** In rem: 0.125 and 0.25 between parts of a control, 0.5 between things that belong together, 0.75 inside rows and fields, 1 inside a sheet and between groups, 1.5 between sections, 2 round a page that stands alone. `styles/spacing.test.ts` fails on anything else. In a sheet there are two edges: boxes start at `--pad`, words 0.75rem further in. What is left over stays in one place, at the end; it is never spread out as air.
2. **Tone, not lines.** Sheets are a shade lighter than the desk they lie on, with round corners. A line has to earn its place (there are three left).
3. **One signal colour, only as a fill behind words, never as the colour of words.** It means "here": the open question, the answer you picked, the slide you are on, the next skill. The thing to press is ink. Because no words are set in the signal, the student can pick any colour and everything stays readable, in light and in dark (`onSignal` picks black or white; tested over the whole colour cube).
4. **Everything has a reference.** Plato is cited by page and letter (Meno 82b). A lesson is by slide and letter: 3a is the first thing said on slide 3 (`study/refs.ts`). Pressing one starts a message that quotes it.
5. **States are shapes first.** Known is a cell that fills up, on the map, in the tree and in every list; shaky and growing are told apart by pattern, not only by colour.
6. **One thing moves, and it goes from here to there.** The highlight in a list, the slide you are on and the picked option each have one piece that glides (`ui/glide.ts`, `Choice`). A panel pushes the rest aside on the same curve and in the same time. On a slide the paper stays and what is on it changes. Everything sets off at once and settles slowly. Nothing moves by itself except what says "wait", and Pip, who blinks.

## What changed on screen

* **Home** is a table of contents: folders open in place, one line per topic. What the pointer or the arrow keys are on is shown at the right, and without either it is the topic you were last in, one press from carrying on.
* **Lesson**: the slide starts where the conversation does, and what works on it follows right under it: its values, then every slide as a number (`SlideStrip`; short bars when there is no room for numbers). Slides are set in the app's face and greys while you learn; pictures and downloads keep their own look, and so do live slides when lesson text is set in the book face.
* **Skill tree**: wires run on tracks of their own (`grow.ts`; tested: no two skills share a track, and no track runs through a name), thicker where more depends on them, and turn round corners.
* **Map**: pale contour lines on graph paper, ideas as cells on pins.
* **Status bar** (off unless switched on): where you are and the keys that work right now. Home, map and tree have single-key shortcuts of their own (`useKeys`) either way.

## The look can be taken apart

Settings opens on **Look** (`settings/look.ts`, `LookSettings.tsx`): six ready-made looks, then every part of one: theme, black instead of grey, signal colour (eight and your own), paper, contrast, sans to mono, the face of lesson text, text size, spacing, corners, motion, numbers in the margin, status bar. A ready-made look leaves text size and motion alone: they aren't taste. Everything reaches the page as data attributes on `:root`; `styles/tokens.css` works out the rest, so a new look is a line in `READY_LOOKS`. Corners round the letters too: the typeface has an axis for it.

A look saved by the other branch is understood: theme, text size and "reduce motion" carry over, the ink colour and the book face (its default) don't.

## One new package

`@fontsource-variable/recursive` (OFL): one variable typeface with an axis from sans to mono (the Letters setting) and one from plain to softly drawn (goes with Corners). The app loads the file with every axis (317 KB for Latin, from the app's own server); the offline lecture carries the 74 KB one, without the soft axis. Widths don't change along it, so nothing is measured twice. `@fontsource-variable/shantell-sans` is no longer loaded.

## Found on the way

* Slides: a wide formula redrawn inside a lesson came out at half its size, with the notes under it far to the side. Chrome reports the old width right after the size of a formula changes (`relaid` in `slides/figures/written.ts`).
* Slides: the slide you left was wiped empty before its copy was taken, so a new slide came in over blank paper (`LiveSlide`).
* Slides, with motion reduced: 1 ms transitions on everything meant the engine measured text while it was still changing size, and the notes under a worked example could land on its last row. There are no transitions at all now. (`redesign` still has this.)
