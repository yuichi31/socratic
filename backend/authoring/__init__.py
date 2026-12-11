"""Lecture authoring: generate a deck the way a professor would (see pipeline.py).

  plan.py      lecture design (why, prerequisites, objectives, chapters, slide plan)
  author.py    per-slide HTML/SVG authoring, vision review and repair prompts
  design.py    the shared visual language (canvas, type, colour) and the page shell
  render.py    headless Chrome/Edge renderer with a layout audit
  slide_build.py  one slide: author, render, review, repair, at most one fresh composition
  pipeline.py  orchestration, progress, teaching notes, syllabus/brief
  persist.py   saving a deck or one slide, the saved plan, quality rows
  quality.py   per-slide quality record and the deck summary
"""
