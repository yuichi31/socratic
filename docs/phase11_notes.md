# Phase 11 notes: the utilitarian look

Branch `utilitarian`, built 2026-12-29 on top of phase 10, to compare with `redesign`. Same app, same server, same features; another way to look at it and move through it.

## Where it comes from

Measured on sites people made by hand, not on galleries: spacing, borders and type sizes read from the pages themselves.

* **usgraphics.com**: everything in multiples of one small step; square boxes with one-pixel lines; colour only as the fill of the one thing to press.
* **git.sr.ht**: a path as the title, tabs on a bar, dense rows with the numbers in narrow columns.
* **The Monospace Web**: one line of text as the unit of all vertical space; headings the size of text, only heavier.
* **oxide.computer**: small figures in mono, nearly square corners, one accent.
* **are.na**: a list may be a list.
* **linear.app**: a theme is a few numbers (base, accent, contrast), not a page of colours.

## The rules

1. **One line is the unit** (`--line`, `--row`, `--bar`). Parts of a screen are separated by lines, not by cards, shadows and air.
2. **One signal colour, only as a fill or a mark, with dark text on it, never as the colour of words.** It means "here": the open question, the thing to press, the slide or row you are on. Because no words are set in it, the student can pick any colour and everything stays readable, in light and in dark (`onSignal` picks black or white; tested over the whole colour cube).
3. **Everything has a reference.** Plato is cited by page and letter (Meno 82b). A lesson is by slide and letter: 3a is the first thing said on slide 3 (`study/refs.ts`). Pressing one starts a message that quotes it. The same margin runs down the home screen, where it says how much of each topic you know.
4. **States are shapes first.** Known is a cell that fills up, on the map, in the tree and in every list; shaky and growing are told apart by pattern, not only by colour.
5. **Motion says where something came from and is over in a fifth of a second.** Nothing moves by itself: the map no longer breathes.

## What changed on screen

* **Home** is a table of contents: folders open in place, one line per topic, how much is known in the margin. What the pointer or the arrow keys are on is shown at the right, and without either it is the topic you were last in, one press from carrying on.
* **Lesson**: slide at the left, conversation at the right, a line between. Under the slide every slide is a cell to press (`SlideStrip`). Slides are set in the app's face and greys while you learn; pictures and downloads keep their own look, and so do live slides when lesson text is set in the book face.
* **Skill tree** is a circuit: levels are rows, wires run on tracks of their own (`grow.ts`; tested: no two skills share a track, and no track runs through a name), thicker where more depends on them.
* **Map** is a survey: contour lines on graph paper, ideas as cells on pins.
* **Status bar** along the bottom of every screen: where you are and the keys that work right now. They are buttons too. Home, map and tree have single-key shortcuts of their own (`useKeys`).

## The look can be taken apart

Settings opens on **Look** (`settings/look.ts`, `LookSettings.tsx`): six ready-made looks, then every part of one: theme, black instead of grey, signal colour (eight and your own), tint and contrast of the greys, sans to mono, the face of lesson text, text size, spacing, corners, motion, numbers in the margin, status bar. A ready-made look leaves text size and motion alone: they aren't taste. Everything reaches the page as data attributes on `:root`; `styles/tokens.css` works out the rest, so a new look is a line in `READY_LOOKS`.

A look saved by the other branch is understood: theme, text size and "reduce motion" carry over, the ink colour and the book face (its default) don't.

## One new package

`@fontsource-variable/recursive` (OFL, 74 KB for Latin): one variable typeface with an axis from sans to mono, which is what the Letters setting moves along. `@fontsource-variable/shantell-sans` is no longer loaded.

## Found on the way

* Slides: a wide formula redrawn inside a lesson came out at half its size, with the notes under it far to the side. Chrome reports the old width right after the size of a formula changes (`relaid` in `slides/figures/written.ts`).
