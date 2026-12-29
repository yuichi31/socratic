# One-shot test plan

> Written for the interface before 2026-12-25. The features are the same, but several moved: the Course tab is now **Outline**, the Whiteboard is the **Sketchpad**, Auto-flip is **Move on by itself** (Settings, Voice), and quizzes appear as cards in the conversation unless you choose "After each chapter" in Settings.

This takes about 45 minutes and covers every feature, in the order a real study session uses them. Each step says what should happen. If a step fails, keep going, note its number, and save the server terminal output.

## 0. Setup (5 min)

1. Pull the latest code (`git pull origin main`).
2. Confirm your `.env` matches `.env.example`:
   ```
   ASSESSOR_FAST_MODEL=gemini-3.5-flash-lite
   ASSESSOR_FAST_THINKING_LEVEL=minimal
   TEACHER_FAST_THINKING_LEVEL=low
   ```
3. Pick a real lecture PDF of 15–40 slides with at least one claim that may be out of date (a "latest" number, a version, a record), plus optionally a `.md`/`.txt` note snippet to test building a lecture from notes.

## 1. Automated checks (10 min, < US$0.10)

```bash
scripts/check_all.sh --live
```

Expected: every line in the summary is `PASS`.
- **Offline part:** 513 backend tests, 7/7 mock evals, 9/9 mutants, 94 frontend tests, types + build, and 19/19 browser UI smoke checks (`scripts/ui_smoke.py`).
- **`live preflight`:** 11/11.
- **`live evals`:** 7 fixtures. One judge failure on a borderline reply is worth noting but isn't a blocker.

## 2. Start (1 min)

On macOS/Linux:

```bash
scripts/start.sh
```

On Windows PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
& ".\.venv\Scripts\Activate.ps1"
Push-Location frontend
npm ci
npm run build
Pop-Location
python -m backend.api
```

Open http://127.0.0.1:8000 in Chrome or Edge (headphones recommended for hands-free VAD; Bluetooth headsets work cleanly with Hold-to-Talk `Space`).

## 3. Home sidebar, upload & lecture building

| # | Do | Expect |
|---|---|---|
| 3.1 | Check the home layout | Persistent ~28–30% left sidebar with topic search (`/`), theme toggle, and Continue Lecture strip |
| 3.2 | Enter a topic (e.g. a starter chip), Length **Medium** → **Build lecture** (needs `GEMINI_API_KEY` and Chrome/Edge); later try **Short** and **Long** | Progress shows Plan → Write, draw and check (n/N) → Assemble, with elapsed time; Short opens in about 2–4 minutes, Medium 4–6, Long 8–10; Long has noticeably more history, connections and named case studies |
| 3.3 | Flip through the generated deck | Clear `intro` / `overview` / `section_intro` / `summary` orientation and chapter recaps; gradual progression (toy concrete example before general rules), practical 80/20 depth, light `"Pause & think"` Socratic prompts, varied visuals with labelled axes, formulas typeset, calm breathing room, and nothing clipped or overlapping |
| 3.4 | `Course` tab on the generated deck | **Why this matters**, **You should already know** (each opens to a refresher + "check yourself" question), **By the end you can**; each chapter opens to its why, goals, what it builds on and common misconceptions |
| 3.5 | Start a session on it with `Auto-narrate` off (default), then toggle `Auto-narrate` on | Initially silent while you browse; once `Auto-narrate` is toggled on (or **Narrate** is clicked), the professor calibrates with a prerequisite check question and points (annotations) at the right parts of the slide |
| 3.6 | Paste notes + a topic → **Build lecture** | The lecture follows your notes' content and order, adding the why, prerequisites and worked examples |
| 3.7 | Upload a multi-file PDF batch → `Course` → **Build outline** | Auto-suggested name; the outline has the same brief (why, prerequisites, objectives) and per-chapter framing |
| 3.8 | In a session, teach through to the end of chapter 1 and press next (or let Auto-flip advance) | A recap card opens before the next slide: 5–10 questions on what was just taught, in new situations, MCQ + open-ended; if still being written it says so and opens when ready; **Skip for now** continues |
| 3.9 | Submit the recap with one MCQ deliberately wrong | Card shows per-question feedback (why your option was wrong, why the answer is right); the misconception appears in the ledger; `Course` lists `Recap n–m · score` under the chapter |
| 3.10 | Open **Download** in the slide dock or hover a deck in `Sidebar` → click its download icon; check `Notes` → **Download .md** | Dock **Download** menu (`Download or save locally / Also auto-saved in data/storage/`) downloads `.pdf`, offline **Vector HTML Deck (`.html`)** (inline SVG + MathML + print-to-PDF), standalone `.svg` diagram, `.png`, or compiled `.md`; Sidebar rows download `.pdf` directly; clicking **Review with tutor** in `Course` switches to Conversation |

## 4. Voice, Hold-to-Talk, speed & auto-narration

| # | Do | Expect |
|---|---|---|
| 4.1 | Open a deck (verify `Auto-narrate` is off by default), then toggle `Auto-narrate` on and flip slides | Opening and flipping slides stay silent while `Auto-narrate` is off; once toggled on, the professor reads deck context, narrates slide 1 in first person ("on my slide"), and begins narrating each new slide on flip |
| 4.2 | Hold `Space` (`Hold to talk`), speak, then release | Red HUD shows timer while held; releasing sends your utterance and restores clean speaker audio |
| 4.3 | Switch voice dropdown (`Orus` / `Charon` / `Sadaltager`) & drag Speed (`1.0×` → `1.4×`) | Speech cadence adapts smoothly without pitch distortion |
| 4.4 | Watch the stats badge (`$… · first word … s`) | First word about 2–3.5 s after releasing speech; click it for per-role cost/latency breakdown |
| 4.5 | Toggle **Hands-free** mic on and interrupt mid-sentence | Audio cuts cleanly, partial reply marks `(interrupted)`, and the professor answers what you asked |
| 4.6 | Enable **Auto-flip** (`L` or topbar pill) and ask a clarifying question mid-countdown | After an `EXPLAIN` slide finishes speaking, a cancellable `Next slide in 2s` pill appears and advances to the next slide automatically; asking a question, holding `Space`, typing notes, or switching to `SOCRATIC_PROBE` pauses/cancels it |

## 5. Socratic probing, subtopic heatmap & misconceptions

| # | Do | Expect |
|---|---|---|
| 5.1 | Ask the professor to quiz you on a subtopic; answer **correctly** | Short confirmation; Course tab subtopic tile turns green (`80%+`) and Exam Readiness updates |
| 5.2 | Answer the next question **wrongly** with a specific misconception | Plain correction, one analogy, narrower probe; stats first word ~2–3.5 s |
| 5.3 | Get it wrong a **second** time | Stops quizzing and explains directly (circuit breaker) |
| 5.4 | Check Course tab | Misconceptions count increments; ledger lists the gap with **Drill gap** and **Mark resolved** |

## 6. Zoom-style annotations & Whiteboard

| # | Do | Expect |
|---|---|---|
| 6.1 | Ask "highlight/circle the key formula on the slide" | Professor draws live vector highlight/circle/arrow + label directly on the slide; bottom `Clear` pill dismisses them |
| 6.2 | Click **Annotate** → pick `Circle` / `Box` / `Pen` / `Laser` → draw → **Show professor** | Mode switches to "Reviewing your sketch"; professor critiques your annotated slide; `Ctrl/Cmd+Z` undoes |
| 6.3 | Open **Whiteboard** → draw a concept → **Show professor** → close | Reviews Excalidraw sketch, then returns cleanly to "Explaining" |

## 7. Visual diagrams (Chat & Notes)

| # | Do | Expect |
|---|---|---|
| 7.1 | Say "can you draw a diagram of this?" | Professor keeps talking while a "Drawing a diagram…" chip runs |
| 7.2 | Wait 15–40 s | Inline `InlineDiagramCard` appears directly inside the Conversation bubble and Notes tab (`Zoom` lightbox + `Pin to whiteboard`) |
| 7.3 | Click **Pin to whiteboard** on a card in Notes/Conversation | Opens Excalidraw with that diagram placed on the canvas |

If a diagram fails `qa_vision` twice, the chip explains why ("Diagram dropped: …"). Occasional drops on dense sketches are expected; every diagram failing is a bug.

## 8. Fact-check

| # | Do | Expect |
|---|---|---|
| 8.1 | Go to a slide with a time-sensitive claim; ask "is this still true today?" | A "Checking the slide on the web…" chip appears |
| 8.2 | Wait 5–15 s | Notes tab shows a card with a verdict, note, and clickable web sources; professor references it next turn |

## 9. Notes (Per-slide & Scribe)

| # | Do | Expect |
|---|---|---|
| 9.1 | After ~4 turns (in **Auto AI** mode) | "Taking notes…" chip completes; Notes tab renders bullets plus optional inline Mermaid concept map, and the slide's bottom notes card picks up key bullets |
| 9.2 | Move into the next chapter | Notes for the previous chapter are merged without overwriting earlier bullets |
| 9.3 | Add, edit, or delete point-form bullets in the **Slide N notes** bar directly below the slide; flip slides & reload | Bullets save per slide immediately, persist across reloads, and appear under **Slide-by-slide notes** in the Notes tab |
| 9.4 | Switch **Auto AI** → **Manual** in `SlideNotesBar` or the Notes tab, then continue talking | Automatic Scribe LLM calls pause completely (zero background note-taking tokens consumed) while your own per-slide bullet edits still save |

## 10. Checkpoint, readiness, grading & debrief

| # | Do | Expect |
|---|---|---|
| 10.1 | Course → click a **subtopic tile** in the heatmap | Jumps to Conversation and quizzes that subtopic |
| 10.2 | Course → **Checkpoint** → submit with one mistake | Graded with feedback; opens live debrief on your mistake; readiness score + subtopic heatmap reflect results |
| 10.3 | Misconceptions ledger → **Mark resolved** | Misconception count decrements and Exam Readiness percentage increases |

## 11. Resilience

| # | Do | Expect |
|---|---|---|
| 11.1 | Drop network, ask a question, restore network | Red banner with **Try again**; clicking resends cleanly and professor answers |

## 12. Memory across sessions

| # | Do | Expect |
|---|---|---|
| 12.1 | Close the tab (ends session), wait ~10 s, reopen from Sidebar or Continue Lecture | Resumes in "Explaining" (no recalibration) on the same slide |
| 12.2 | Ask "what did we cover last time?" | Accurate summary including earlier open/resolved misconceptions |

## 13. Cost check

```bash
curl -s http://127.0.0.1:8000/api/projects/<project_id>/usage | python -m json.tool
```

Get `<project_id>` from `curl -s http://127.0.0.1:8000/api/projects`. Expect per-session cost and average first-audio latency; a 45-minute run should total roughly US$2–4.

## 14. v2: fast start, quality, redo, extra slides, review cards

| # | Do | Expect |
|---|---|---|
| 14.1 | Build a **Medium** lecture on a maths-heavy topic | The study view opens after the plan plus the first 3 slides (about 1–2 minutes); "Building the rest of the lecture · n / N ready" under the slides; unbuilt slides show "still being drawn"; Next waits on an unbuilt slide and continues by itself with Auto-flip on |
| 14.2 | Open a worked-example slide | Its numbers are right; plots are smooth curves (computed points), not hand-drawn shapes |
| 14.3 | `curl -s http://127.0.0.1:8000/api/projects/<id>/quality \| python -m json.tool` | `summary.computed` > 0, `clean_final_rate` close to 1, few fallbacks |
| 14.4 | On any slide: **Redo slide**, type "simpler", Redo | "Redrawing slide…", then a new version of the same slide (different composition); the deck PDF download includes it |
| 14.5 | Ask the professor "can you show another worked example of this?" | About a minute later an extra slide **5a** opens (pill "Extra slide 5a · … ← Back to slide 5"); the professor talks about it; it is in the filmstrip after slide 5 |
| 14.6 | Dock → **Add a slide…** → "a diagram comparing X and Y" | Same as 14.5, without asking the tutor |
| 14.7 | Get a recap MCQ wrong, then next day open **Due today** in the sidebar | Cards from slide check questions and your missed item; Space shows the answer, 1–4 rate; the button labels show the next interval |
| 14.8 | `Course` → **Export to Anki (.tsv)**, import in Anki (Basic, tab-separated, allow HTML) | One note per card, tagged `socratic::<deck>` |
| 14.9 | `uv run python scripts/deck_eval.py --topics btree-indexes` | `data/deck_eval/<timestamp>/report.md` with a score and `index.html` showing every slide |

## 15. Live slides and the knowledge map

| # | Do | Expect |
|---|---|---|
| 15.1 | Open a slide with a curve and a slider; drag the slider, then the point | Curve, labels and numbers follow; ask "why did it do that?" and the tutor knows what you moved |
| 15.2 | **Draw your guess first**, then draw across the axes | The real curve appears with the gap shaded; the tutor says where you were off and asks why, without giving the reason |
| 15.3 | Type "show me 10%" on a slide with a rate | The slider moves at once and the tutor says what changed |
| 15.4 | Home → **What you know** (two or more topics) | A plot with a sculpture for every topic, its ideas round it filled by how well you know them, and what topics share with a reason; "Quiz me on this" opens the lesson on that slide and asks |
| 15.5 | Ask a question back instead of answering | It is answered, and not marked wrong |

## 16. Skill trees, Pip, offline lectures

| # | Do | Expect |
|---|---|---|
| 16.1 | Home → **Skill tree**, type a goal, **Plan it** | Within about 15 seconds a hill comes up terrace by terrace, the goal on the summit; ideas you showed in other topics are filled already |
| 16.2 | **Find my place**, answer | At most six questions; after a right answer everything under that skill fills too |
| 16.3 | Pick a skill → **I know this** | Three questions, marked together; when passed, stone breaks off its sculpture and the cracks of the next skill light up |
| 16.4 | Pick a skill → **Learn it**, finish the lecture | No opening questions; it stays out of what later skills cover; the end offers **Test me on it** |
| 16.5 | **Change the tree**, "less theory" | A new plan; what you showed is still there |
| 16.6 | In a lesson press `T`, explain, **Quiz Pip** | Pip starts from a wrong idea, needs a reason to drop it, and can only answer what you said |
| 16.7 | Lesson title → **Download** → the lecture, to use offline; open it with the network off | Sliders, guessing, explanations and questions all work |

## 17. Folders, the map, and what trees do

| # | Do | Expect |
|---|---|---|
| 17.1 | Drag a topic onto **New folder**, name it; open the folder and start a topic there | The topic is in it; the new one is built into it |
| 17.2 | With three loose topics, **Sort my topics for me** | A proposal you can change; nothing has moved until **Move them** |
| 17.3 | **What you know** → drag, scroll, pull an idea; **2D**, **3D**, **Freeze** | It turns, comes closer, springs back; lies flat and stands up; frozen, dragging moves it, and the angle is still there next time |
| 17.4 | Click a skill of the tree on the map → **Learn it**, then Back | A lecture starts; Back returns to the same skill on the map |
| 17.5 | In a tree, **Add a skill or a topic**: "KV cache" | It finds its place, with its own branch |
| 17.6 | **Practise** | Mixed questions, what is fading first; a wrong answer dulls the skill, a right one frees more of its sculpture |
| 17.7 | **Go past the goal** → **Suggest three goals**, pick one | The tree grows on; the old goal is a skill on the way |

## Reporting back

For each failed step, record:
- its number;
- what you saw;
- the server terminal output around it;
- the stats breakdown (step 4.4) if the issue is latency.

## 18. The room

| # | Do | Expect |
|---|---|---|
| 18.1 | Open the app in a new tab | A block rises, its cracks light up, it breaks open; you can type before it is done. Reload: no opening |
| 18.2 | Type a question on home | The cracks round the bust light up the longer it gets; **Start** knocks pieces off |
| 18.3 | Open a topic from the row, then go back | The camera walks up to its sculpture, and back; no blank page in between |
| 18.4 | Answer a question right | A knock, pieces fall and sink, the number goes up |
| 18.5 | Put a mistake right (Outline → Resolved), go home | A gold seam on that sculpture and on the bust |
| 18.6 | Settings → **Sculptures and 3D** off | Everything works on plain pages; home shows folders, the map is flat |
| 18.7 | Drag a sculpture onto a folder's chip | It is in the folder, and takes its colour |
| 18.8 | Press the statue, or the palette | **Make it yours** takes the place of the question. Pick another statue: the old one sinks, the new one rises. Esc or **Done** goes back |
| 18.9 | Pick a stone and a colour | Every sculpture changes, and sun, seams, glow and paper take the colour; the tree and the map too. It is all still there after a reload |
| 18.10 | Drag the statue sideways, let go | It turns, runs on, and after a moment looks at you again |
| 18.11 | Rest the pointer on a topic's sculpture | It goes round slowly, and home when you leave. Not with Motion off |
| 18.12 | Switch topics to **Folders**; drag a paper onto a folder; open it | The folder leans open while you are over it; the topic is in it |
| 18.13 | A topic's menu → **Change its sculpture** | The one you picked comes up in its place, here, in the lesson and on the map |
