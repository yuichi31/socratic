# Phase 4b notes: lecture authoring (and an outline built the way a professor would build it)

Built 2026-12-10. This replaces Phase 4's one-shot deck generator (`backend/ingestion/generator.py`, removed). That generator filled one Pillow template per slide: heading, subtitle, bullets, callout, takeaway. Every slide looked the same, most of the canvas was empty, there were no diagrams, and nothing said why the topic mattered or what the student had to know first. The outline for uploaded decks had the same gap: it gave chapter titles and nothing a professor would actually prepare.

## What was built

| Area | Where | What it does |
|---|---|---|
| Lecture plan | `backend/authoring/plan.py` | One `deep_grader` call plans the lecture the way a professor would: audience, big idea, **why** it matters (the concrete problem it solves), a hook, **assumed knowledge** (2–5 items, each with why it is needed, a 15-second refresher and a check question), 3–5 **measurable objectives** ("derive", "compute", "diagnose", never "understand"), 2–4 chapters (each with its own why, objectives, prerequisites and the misconceptions students bring), and a slide-by-slide arc. Every slide gets an *assertion* headline (a full-sentence claim), the content it must carry, the specific visual that proves the claim, a talk track, a check question with its answer, and a misconception to watch for. The arc opens with title → why → prerequisites → objectives and closes with synthesis → practice, and has at least one worked example and one misconception slide. |
| Slide authoring | `backend/authoring/author.py`, `design.py` | Each slide is written for its own content as an HTML fragment with inline SVG (diagrams and plots computed from real numbers, with axes and units) and MathML (formulas). `design.py` gives **design tokens only** (palette, type stacks, the 1600×900 canvas, footer), never a layout: the brief asks for assertion–evidence slides, a composition that changes from slide to slide, 65–90% of the canvas used, body text of 22–28 px, and `data-anchor` on the 3–6 things the tutor will point at. `sanitize_fragment` strips scripts, event handlers, frames, forms and anything remote. |
| Rendering + layout audit | `backend/authoring/render.py`, `audit.py` | A real headless Chrome / Edge, driven over the DevTools protocol with the existing `websockets` package (no new dependency), with every network request blocked. Each render returns the PNG, the slide's text, anchor boxes in the tutor's `0..1000` coordinates, and a measured audit: text outside the slide, content clipped by its box, SVG labels cut off, overlapping text, text under 18 px (12 px for sub- and superscripts in formulas), and canvas coverage under 42%. |
| Review + one repair | `author.review_slide`, `author.repair_slide`, `pipeline._build_slide` | `qa_vision` looks at the rendered PNG like a designer and a professor would (collisions, clipping, cramped boxes, wrong maths, inconsistent notation). Every measured and reviewed problem goes back to the author with the image, for one repair. The repair is kept unless the measured audit got worse. |
| Pipeline + course | `backend/authoring/pipeline.py` | `build_deck` = plan → (author → render → review → repair) for each slide, 5 at a time, with progress callbacks. `save_deck` stores the PNGs, the authored HTML (for future editing), a PDF and the slide rows. Each slide row carries **teaching notes**: its role, claim, key message, talk track, check question and answer, misconception, and anchor boxes. `brief_from_plan` and `chapters_from_plan` turn the plan into `ProjectState.brief` and the syllabus. |
| Background generation | `backend/authoring/tracker.py`, `api/projects.py`, `services.py` | `POST /api/projects/generate` now returns **202** with a `generation_id` and runs in the background. `GET /api/generations/{id}` reports the stage (`planning` / `writing` / `saving` / `done` / `failed`), slides done of total, a message, the elapsed time, and the project id when finished. Before starting it checks the models, the key and the browser, and answers 503 with what is missing. A failed generation leaves no project behind. |
| Outline for uploaded decks | `curriculum/syllabus.py`, `prompts.py`, `service.py` | Same professor framing: one `deep_grader` call returns the course brief (why, hook, prerequisites with refreshers and check questions, objectives) plus each chapter's why, objectives, prerequisites and misconceptions. Slide spans are still repaired deterministically. |
| Tutor context | `agents/context.py`, `directives.py`, `ingestion/slides.py`, `voice/session.py`, `agents/teacher.py` | Each turn now sees why the course matters, the big idea, the assumed knowledge with its check questions, the objectives, the current chapter's why, goals, prerequisites and typical misconceptions, and (generated decks) the current slide's teaching notes, including where to point. `CALIBRATE` opens with one of the prerequisite check questions, so the tutor learns whether the foundation is there before building on it. |
| UI | `ProjectPicker.tsx`, `CoursePanel.tsx`, `api.ts`, `styles.css` | **Build lecture** polls the generation and shows the three stages, slides done of total and elapsed time. Slide counts are 8 / 12 / 16 / 20 (API: 6–24). The course panel shows **Why this matters**, **You should already know** (each item opens to its refresher and a "check yourself" question) and **By the end you can**, and each chapter opens to its why, goals, what it builds on and the common misconceptions. |

## Measured (real models, 2026-12-10)

12-slide lecture, "Black-Scholes and dynamic delta hedging", math depth. Models: `gemini-4-neon` (plan), `gemini-4-hydrogen` low thinking (author and repair), `gemini-4-hydrogen` (review).

| Step | Time |
|---|---|
| Plan | 125 s (over the old 120 s `deep_grader` timeout, now 240 s) |
| Author | 15–31 s per slide, 7–11k characters of HTML each |
| Render + audit | 0.2–0.4 s per slide |
| Review + repair | about 70 s for all 12, at 5 in parallel |
| **End to end (estimate)** | **about 4–6 minutes** |

Quality:
- The plan was what a professor would write. Its hook: two traders who disagree on the stock's direction but agree on the option price. Its prerequisites were GBM, Itô's lemma, no-arbitrage and the heat equation, each with a check question. Its objectives were measurable, and its misconceptions were real ones ("N(d₁) is the probability of finishing in the money").
- Every number on the worked-example slide checks out (d₁ = 0.175, N(d₁) = 0.5695, C = $4.615, Γ = 0.0393, Θ = −$10.47/yr, net 1-day P&L +$0.0571).
- The first pass had layout defects on 5 of 12 slides. The audit caught 4 of them; the review caught the rest, including a wrong number ("2.5× the variance spread") and a sign error. After one repair, 11 of 12 slides measured clean, and the 12th was 5 px over.

## Decisions

1. **No templates, only tokens.** A template decides the composition before the content is known, which is why every slide looked the same and most of the canvas was empty. The model chooses a composition for each slide's own claim and evidence; consistency comes from the palette, type and footer.
2. **Assertion–evidence slides.** A full-sentence claim as the headline, and a visual that proves it. Bullets are for the talk track, which now lives in the teaching notes and not on the slide.
3. **HTML + SVG + MathML rendered by a real browser.** This gives real typography, real formulas and real plots with no new dependency. Playwright and latex2mathml would each need approval for `uv add`; the hand-written DevTools client and MathML written by the model avoid both. If a dependency is ever approved, Playwright is the one to take, because it would replace `ChromeRenderer` behind the same `SlideRenderer` protocol.
4. **Measure, then look, then repair once.** The DOM audit is exact but blind to shapes crossing text. The vision review sees those and also checks the maths, but it is a second opinion, so a failed review never blocks a slide. One repair keeps the time bounded; a repair that makes the measured layout worse is thrown away.
5. **Generation runs in the background.** Minutes are too long for an HTTP request. The tracker is in memory, which is fine for a single local user: after a restart the UI says the generation is gone, and you start again.
6. **The plan is the course.** The same plan that drives the slides becomes the brief, the chapters and the teaching notes, so the tutor, the outline and the slides cannot drift apart.
7. **The offline notes-to-slides path is gone.** It only made template slides, so a key is now needed to build a lecture. Uploading PDF/PPTX still works without one.

## Dependencies

None added. Generating lectures needs Chrome or Edge installed (`SLIDE_BROWSER` overrides the path).

## Known gaps / next

- **Run end to end in the real UI** with the API key (the stages were verified separately: models on the laptop, rendering in Chrome).
- **Cost per lecture is not yet measured.** It is roughly 1 plan call on Neon plus about 26 calls on Hydrogen; read it from `/usage` after the first real run.
- **No slide editing yet.** The authored HTML is stored per slide (`…/slides/NNNN.html`) so that roadmap 6B can edit or insert slides and re-render them.
