"""Background workers (Phase 3), run by ``backend.jobs.JobRegistry``.

  visual.py     draw_diagram: generate -> browser render -> vision check (1 retry)
  extra_slide.py  make_slide: one extra slide after a deck slide, authored and checked like a deck slide
  factcheck.py  fact_check_slide: Google-Search-grounded check -> Citation
  scribe.py     scribe_notes during a session; summarize_session at the end
  recap.py      prepare_recap: the recap quiz for the span the student is finishing
  prompts.py    every prompt above

``register_workers`` wires the job kinds to their handlers.
"""

from __future__ import annotations

from backend.jobs.registry import JobRegistry

EXTRA_SLIDE_TIMEOUT_S = 360  # worst case is about 3 minutes of model calls; the default 180 s is too tight


def register_workers(jobs: JobRegistry) -> None:
    from backend.workers.extra_slide import make_slide
    from backend.workers.factcheck import fact_check_slide
    from backend.workers.recap import prepare_recap
    from backend.workers.scribe import write_notes
    from backend.workers.visual import draw_diagram

    jobs.register("draw_diagram", draw_diagram)
    # A slide goes through plan, numbers, author, render, review, repair and maybe a fresh attempt.
    jobs.register("make_slide", make_slide, timeout_s=EXTRA_SLIDE_TIMEOUT_S)
    jobs.register("fact_check_slide", fact_check_slide)
    jobs.register("scribe_notes", write_notes)
    jobs.register("prepare_recap", prepare_recap)
