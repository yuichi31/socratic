"""HTTP + WebSocket layer. Thin: parses requests and delegates to Services / VoiceSession.

  app.py       create_app() factory, static frontend mount
  projects.py  REST: health, projects (upload/ingest), slide PNGs
  ws.py        /api/session WebSocket -> VoiceSession
"""
