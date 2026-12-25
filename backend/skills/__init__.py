"""Skill trees: a goal broken into skills that rest on each other, and which of them the student has.

  tree.py       the shapes, and what makes a planned tree sound (no cycles, one goal at the top)
  standing.py   what the student has of it, from tests, lessons in any topic, and what rests on what
  placement.py  which question to ask next to find where they stand in as few as possible
  planner.py    the model calls: the tree, its placement questions, a test of one skill
  store.py      one row per tree
  service.py    the I/O around them; the API calls this
"""
