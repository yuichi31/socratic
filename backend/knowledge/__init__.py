"""What a student knows across all their topics.

  names.py    is this the same concept under another name? (rules, scored by evals/concept_links.py)
  graph.py    the map: every topic's concepts, merged where they are the same, with how well each one sits
  linker.py   connections rules can't see, found by a model once per topic and stored
  store.py    those connections in the database

The map is drawn on the home screen (api/knowledge.py), told to the tutor (``graph.elsewhere``), and to the planner of a
new lecture (``graph.record``).
"""
