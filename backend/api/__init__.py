"""HTTP + WebSocket layer. Thin: parses requests and delegates to Services / VoiceSession.

  app.py       create_app() factory, static frontend mount
  projects.py  REST: health, projects (upload/ingest), slide PNGs
  authoring.py REST: slide quality record, Redo this slide
  curriculum.py REST: outline, calibration, depth, checkpoints, final exam, grading
  ws.py        /api/session WebSocket -> VoiceSession
"""
