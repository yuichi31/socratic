# Phase 1: voice and whiteboard loop, implementation notes

## What was built

- **Streaming teacher turns** (`backend/agents/teacher.py`). Providers and the router are async and stream. The reply phase emits a sentence as soon as it's complete, and the probe phase's assessment call stays non-streamed. Cancelling a turn (barge-in) still records it:
  - finished steps are kept as they are;
  - the step in flight keeps only the text generated so far, with no tool calls and no signatures, so history never holds a tool call without its result.
- **Speech** (`backend/speech/`): Gemini for both directions, behind `STTProvider` and `TTSProvider`:
  - **STT:** `gemini-3.5-transcribe`, one finished utterance per request, sent inline. `custom_vocabulary` is on the interface but not used yet; it's meant for biasing recognition toward slide terms later.
  - **TTS:** `gemini-3.8-flash-lite-tts`, streamed as 24 kHz `audio/L16` PCM. Delivery cues go in `speech_metadata.style`, never in the text, because Gemini 3.8 TTS reads the text verbatim.
  - Both use a client created with `api_version="v1beta"`.
- **Voice session** (`backend/voice/session.py`): STT → teacher stream → per-sentence TTS, with generation and speech overlapping. It runs independently of the transport.
- **API** (`backend/api/`): REST for decks and slide PNGs, one WebSocket per study session, and the built frontend served at `/`.
- **Frontend** (`frontend/`, React + Vite): deck upload/list, slide viewer, transcript, typed input, mic with in-browser VAD, an Excalidraw whiteboard, and gapless PCM playback.

## Decisions

1. **Barge-in is three steps in the browser,** so a cough doesn't cut the tutor off:
   - when the VAD hears a voice, the AudioContext is paused (instant and reversible);
   - once the VAD confirms real speech, audio is dropped and `interrupt {turn_id, spoken_ms}` is sent;
   - if the VAD decides it was a misfire, playback resumes.
2. **`spoken_ms` is audio actually played, not wall time.** `playbackClock.ts` sums each scheduled chunk's elapsed share, so gaps caused by late chunks don't count.
3. **Working out what was heard is an approximation.** The server knows each sentence's audio length. It takes every sentence that finished playing, plus the share of the current sentence's words proportional to time played, assuming even pace within a sentence. The stored reply is then cut to that text, with "[user interrupted]".
4. **Only unfinished turns can be interrupted.** The browser sends an interrupt only while the turn is still generating or its audio is still queued. Otherwise a turn the student heard in full would be wrongly marked interrupted.
5. **TTS failure degrades to text.** Sentences keep arriving and showing in the transcript. One error is shown, and TTS isn't retried for the rest of the session.
6. **Audio travels as base64 inside JSON frames.** That's simple to debug and about 33% larger than binary frames, which is fine on localhost. Switch to binary frames if the app is ever hosted.
7. **Mode changes from the UI.** Opening the whiteboard sets `WHITEBOARD_CRITIQUE`, so the sketch goes with every turn; closing it sets `EXPLAIN`. "Show the tutor" sends a PNG snapshot. The whiteboard summary is not generated automatically yet.
8. **Typed input uses the same pipeline minus STT.** It's handy without a mic and for debugging.
9. **No Scribe yet.** Closing a session keeps the existing `rolling_summary` and saves the slide position. The Phase 3 Scribe will write real summaries.

## Departures from the spec, for you to confirm

- **Slides render as server PNGs (`<img>`), not with `pdfjs-dist`.** The student sees exactly the image the model sees, and there's one rendering path. pdf.js would only be needed for text selection or highlighting, which the spec parks.
- **The voice stack is Gemini for everything,** instead of Groq/Deepgram STT and Cartesia/ElevenLabs/OpenAI TTS. That was your decision, and the spec's §4A has been updated to match.

## Known limits and next steps

- **Not run against live Gemini yet,** because no key has been added. The adapters follow Google's documented request shapes and are tested with fake clients. Run `evals/run_evals.py --mode live` and a real session once the key is in `.env`.
- **Latency hasn't been measured.** Each turn makes one STT call before the teacher starts. The first audio needs the first full sentence plus one TTS round trip.
- **Echo:** the browser's echo cancellation is on, but headphones are recommended.
- **Blocking calls in the server:** SQLite and storage calls are synchronous inside async handlers. That's fine for one local user; move them to threads or an async driver before hosting.
- **Sessions are in memory:** a server restart drops live sessions. Projects are persisted.
