"""Speech-to-text and text-to-speech behind small interfaces.

  base.py    STTProvider / TTSProvider, Transcript, AudioChunk (s16le mono PCM)
  gemini.py  Gemini adapters (the only module here that imports google-genai)
  audio.py   PCM / WAV helpers
  factory.py builds the configured adapters from Settings
"""

from backend.speech.base import AudioChunk, SpeechError, STTProvider, Transcript, TTSProvider

__all__ = ["AudioChunk", "SpeechError", "STTProvider", "Transcript", "TTSProvider"]
