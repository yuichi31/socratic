# Phase 6 notes: the redesign, settings, and quizzes inside the conversation

Built 2026-12-25 on top of `6a87794`.

## What was wrong

* About 30 controls were on screen during a lesson, most of them unused at any moment, and none could be removed.
* Quizzes lived in their own tab at the end of a chapter, away from the conversation about the thing being tested.
* A lecture was built before the tutor knew anything about the student.
* A question had two exits: answer it or fail it. There was no way to ask for a hint.

## What may be on screen

The lesson shows the slide, the conversation, one place to answer, and at most one suggestion. Anything else has to pass: *does the student need it in the next ten seconds?* If not, it goes behind "…", a panel, or `Ctrl K`.

* The tutor's words are set in a reading serif, the student's in their own ink colour. No bubbles, avatars or labels.
* One highlighter yellow, used in the app for one thing: the question waiting for an answer.
* Status is a sentence, shown only when there is something to say.

## Decisions

1. **One settings object in the browser** (`settings/schema.ts`), stored as one JSON value and cleaned on load. Old per-preference keys are read once. The server gets what the tutor needs (`preferences.style`) on every connect and doesn't store it.
2. **Presets are patches**, not modes. Choosing "Conversation" sets values; every one can be changed after.
3. **A tool that is off is off everywhere**: the button, the shortcut, the command list, and the tutor's tool list (`agents/style.disabled_tools`), so the model can't offer a diagram the student switched off.
4. **Quick checks are ordinary assignments** (`kind="quick_check"`, one item), so grading, misconceptions, mastery and review cards work unchanged. A card waits for the tutor to finish and never appears while a question is open. Skipping costs nothing. Mastery needs three checks before they count on their own.
5. **Hints don't count as tries.** At most three per question, each narrower, none with the answer. "Just explain it" ends the question without marking it wrong.
6. **Tries before explaining** is the breaker with a student-chosen limit. Unset means `BREAKER_THRESHOLD`.
7. **Opening questions**: at most three, each answerable by one tap, always skippable, and they may change length and depth. The result goes to the planner and becomes the tutor's baseline.
8. **Free tier**: a per-minute limit moves that reply to the stand-in model at once; a daily limit does it for the rest of the day. The student sees a slower or silent tutor, not an error. Speech is sent in two requests per reply instead of one per sentence.
9. **Slides**: larger type, one picture leads, fewer boxes, the highlighter at most once. Existing lectures keep their old look; "Redraw it" gives a slide the new one.

## Bugs found on the way

* The student's calibration baseline was saved but never reached the tutor's prompt.
* A `[measured]` delivery tag could be shown and read out loud.
* One per-minute speech limit silenced the voice for the whole session.
* The right answer in generated multiple-choice questions was nearly always the first. The order is now shuffled.
* The narrower follow-up question sometimes contained the answer.
* `authoring/export.py` didn't parse on Python 3.10, which `pyproject.toml` allows.

## New packages (frontend only)

`temml` (maths as MathML, no fonts to download) and three `@fontsource-variable` faces: Literata, Schibsted Grotesk, Atkinson Hyperlegible Next. All are bundled, so the app makes no font requests to other sites.

## Checked

* Offline: 513 backend tests, 7/7 mock evals, 9/9 mutants, 87 frontend tests at the time, types, both builds, 16/16 in `scripts/ui_smoke.py` (fake microphone, voice detection and a sent sketch included).
* Real Gemini, free tier (`scripts/live_session.py`): explanation, wrong answer, hint, right answer, quiz card, talking it through; the opening questions; one 8-slide lecture (first three slides after about a minute, all eight after 134 s).
* Looked at in Chromium at 1366 px and 390 px, light and dark.

## Not checked

* A real microphone and a real voice in the new screen.
* The live eval judge (costs money; not asked for).
* The hosted demo speaks no audio and can't build new lectures.
