"""Live voice sessions, independent of the transport.

  session.py   VoiceSession: STT -> teacher (streamed) -> per-sentence TTS, barge-in
  timeline.py  which part of a reply the student actually heard
  protocol.py  WebSocket message contract (mirrored in frontend/src/protocol.ts)
"""
