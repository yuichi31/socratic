# Phase 7 notes: motion, character, and a QA pass

Built 2026-12-25 on top of phase 6.

## Motion

It felt fast because things appeared at once and vanished at once. The rule now: **nothing blinks**. A touch answers immediately (`--t-touch`); everything else arrives over most of a second and settles, and leaves a little quicker than it came.

* Timings and curves are tokens (`styles/tokens.css`); every animation is in `styles/motion.css`, loaded last. Don't put durations in component CSS.
* **One shot between screens** (`ui/motion.ts` `moveTo`, the View Transitions API). The slide travels from the topic list into the lesson and between the three layouts. Browsers without it get the plain change.
* **Leaving** (`useLeaving`): when React removes a panel, dialog, menu or notice, a lifeless copy plays the exit. Callers don't manage state for it. Swapping one panel for another only changes the content.
* **Words soak in** (`InkText`, `text/words.ts`) once per word, queued sentence by sentence. A reply that is already on the page never replays.
* **Drawn by hand**: the highlighter is one stroke per line of text (`ui/Marker.tsx`) and dries when the question is answered; ticks, crosses and the ring around a chosen answer draw themselves (`components/PenMarks.tsx`); so do the tutor's marks on a slide.
* **The thread glides** to its end (`useFollowEnd`). Only a scroll by hand stops it. A new quiz card taller than the screen stops at its first line.
* "Reduce motion" (or the system setting) turns all of it off, including the parts in script.

## Character

Three voices in type: the tutor in Literata, the student in their ink, and stage directions (chapter, slide titles, status) in Literata italic. Display sizes use the font's optical-size axis. The desk and shadows take a little of the ink colour the student picked.

## Found by walking through every flow, and fixed

* Silent mode: a quiz card could appear in the middle of a reply (`SessionView.replying`), and "Move on by itself" left no time to read. It now waits for about reading speed when a reply made no sound (`session/pacing.ts`), and counts down from 3 instead of 2.
* A lecture that couldn't be built showed nothing at all. It now says why, with "Try again".
* Number keys, arrow keys: arrows turn slides from an empty message box.
* Slides turned while the server was away jumped back on reconnect.
* A link to a deleted topic opened an empty lesson. It goes home and says so.
* Errors carried status codes and covered the Hint button. They read as sentences, sit at the top, and leave after 10 s unless there is something to retry.
* Slides that aren't 16:9 ran over the controls.
* Menus ran off a phone's screen; the speed slider ran out of the settings panel; the drawing toolbar covered the slide's title; the build status covered the "previous" button (it is in the header now); labels on boxes covered the text above them.
* "Quiz me" while a card was already being written asked for a second one.

## Checked

513 backend tests, 94 frontend tests, types, both builds, 19/19 in `scripts/ui_smoke.py`, axe-core on 25 screens in light and dark (no contrast or name problems left), 390 px and 1366 px. Real Gemini on the free tier in the new interface: opening questions, an 8-slide lecture (ready to start 61 s after pressing Build), explanation, wrong answer, hint and quiz card.

Not checked: a real microphone, and the voice in the new screens (the free speech allowance was used up).
