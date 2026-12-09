# One-shot test plan

This takes about 45 minutes and covers every feature, in the order a real study session uses them. Each step says what should happen. If a step fails, keep going, note its number, and save the server terminal output.

## 0. Setup (5 min)

1. Pull the latest code (`git pull`) in Git Bash at the repo root.
2. Add these lines to `.env`. They are in `.env.example`; your `.env` predates them:
   ```
   ASSESSOR_FAST_MODEL=gemini-3.5-flash-lite
   ASSESSOR_FAST_THINKING_LEVEL=minimal
   TEACHER_FAST_THINKING_LEVEL=low
   ```
3. Pick a real lecture PDF of 15–40 slides with at least one claim that may be out of date (a "latest" number, a version, a record).

## 1. Automated checks (10 min, < US$0.10)

```bash
scripts/check_all.sh --live
```

Expected: every line in the summary is `PASS`.
- **Offline part:** about 200 backend tests, 7/7 mock evals, 9/9 mutants, and the frontend tests, types and build.
- **`live preflight`:** 11/11.
- **`live evals`:** 7 fixtures. One judge failure on a borderline reply is worth noting but isn't a blocker.

## 2. Start (1 min)

```bash
scripts/start.sh
```

Open http://127.0.0.1:8000 in Chrome or Edge, with headphones on.

## 3. Upload and outline

| # | Do | Expect |
|---|---|---|
| 3.1 | Upload the PDF | The study view opens and shows "connected" in the top bar |
| 3.2 | Course tab → Build outline | 2–8 chapters with slide ranges, in under ~10 s |

## 4. Calibration and voice

| # | Do | Expect |
|---|---|---|
| 4.1 | Mic on. Answer the tutor's calibration questions out loud | Your words appear correctly as "You"; the tutor replies by voice, sentence by sentence |
| 4.2 | Watch the stats badge in the top bar (`$… · first word … s`) | First word about 2–3.5 s after you stop speaking; click it for the breakdown |
| 4.3 | Interrupt the tutor mid-sentence | Audio stops at once, the reply is marked as interrupted, and the tutor answers what you said |

## 5. Socratic probing (the fast assessor)

| # | Do | Expect |
|---|---|---|
| 5.1 | Ask it to quiz you on the current slide; answer **correctly** | A short confirmation, then it moves on |
| 5.2 | Answer the next question **wrongly** with a specific wrong belief | It says plainly what's wrong, gives an analogy and asks a narrower question. Stats: first word stays about 2–3.5 s |
| 5.3 | Get it wrong a **second** time | It stops quizzing and explains directly (circuit breaker) |
| 5.4 | Course tab | The open misconception count went up |

## 6. Whiteboard

| # | Do | Expect |
|---|---|---|
| 6.1 | Whiteboard → draw the slide's idea with one deliberate mistake → "Show the tutor" → ask "what's wrong with my sketch?" | The mode badge shows "Reviewing your sketch"; it names the specific mistake |
| 6.2 | Close the whiteboard | The mode returns to "Explaining" |

## 7. Diagrams (Visual Worker)

| # | Do | Expect |
|---|---|---|
| 7.1 | Say "can you draw a diagram of this?" | The tutor keeps talking; a "Drawing a diagram…" chip appears |
| 7.2 | Wait 15–40 s | The whiteboard opens on its own with a readable diagram beside your sketch; the chip changes to "Diagram on the whiteboard" |
| 7.3 | Your next turn | The tutor can refer to the diagram |
| 7.4 | Ask for an SVG-style picture ("draw the memory layout as a picture") | Same as 7.2, as one image |
| 7.5 | Notes tab → Diagrams → click one | It is placed on the whiteboard again |

If a diagram is dropped, the chip says why ("Diagram dropped: …"). One drop in several tries is acceptable; every one failing is a bug.

## 8. Fact-check

| # | Do | Expect |
|---|---|---|
| 8.1 | Go to the slide with the possibly outdated claim; ask "is this still true today?" | A "Checking the slide on the web…" chip appears |
| 8.2 | Wait 5–15 s | Notes tab: a card with a verdict, a note and clickable sources; next turn, the tutor mentions it |

## 9. Notes (Scribe)

| # | Do | Expect |
|---|---|---|
| 9.1 | After about 4 turns | A "Taking notes…" chip appears, then the Notes tab has bullets under the chapter heading |
| 9.2 | Move into the next chapter | Notes for the previous chapter are written |

## 10. Checkpoint, grading, debrief

| # | Do | Expect |
|---|---|---|
| 10.1 | Course → checkpoint for a chapter | 3–5 items, at least one short answer and one fill-in |
| 10.2 | Answer with one deliberate mistake → Submit | Graded with feedback; the tutor opens a debrief about your exact mistake |

## 11. Resilience

| # | Do | Expect |
|---|---|---|
| 11.1 | Turn Wi-Fi off, ask something, turn Wi-Fi back on | A red banner with **Try again**; clicking it resends your question and the tutor answers normally |

## 12. Memory across sessions

| # | Do | Expect |
|---|---|---|
| 12.1 | Close the tab (ends the session). Wait about 10 s, reopen the deck | Mode "Explaining" (no recalibration) and the tutor picks up from the same slide |
| 12.2 | Ask "what did we cover last time?" | An accurate summary, including what you struggled with |

## 13. Cost check

```bash
curl -s http://127.0.0.1:8000/api/projects/<project_id>/usage | python -m json.tool
```

Get the project id from `curl -s http://127.0.0.1:8000/api/projects`. Expect per-session cost and average first-audio latency. A 45-minute run should come to roughly US$2–4.

## Reporting back

For each failed step, send:
- its number;
- what you saw;
- the server terminal output around it;
- the stats breakdown (step 4.2) if the problem is latency.
