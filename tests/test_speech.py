"""Speech adapters (no network), audio helpers, timeline."""

import pytest
from google.genai import types

from backend.config import Settings
from backend.speech import SpeechError
from backend.speech.audio import make_wav, rate_from_mime, split_wav
from backend.speech.factory import build_stt, build_tts
from backend.speech.gemini import GeminiSTT, GeminiTTS, audio_from_chunk, transcription_config, tts_request
from backend.voice.timeline import SpokenTimeline


class FakeModels:
    def __init__(self, response=None, chunks=()):
        self.response, self.chunks, self.calls = response, list(chunks), []

    async def generate_content(self, **kw):
        self.calls.append(kw)
        return self.response

    async def generate_content_stream(self, **kw):
        self.calls.append(kw)

        async def gen():
            for c in self.chunks:
                yield c

        return gen()


def fake_client(models):
    return type("C", (), {"aio": type("A", (), {"models": models})()})()


def _audio_chunk(data: bytes, mime="audio/L16;codec=pcm;rate=24000"):
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=[types.Part(inline_data=types.Blob(data=data, mime_type=mime))]))]
    )


# STT


@pytest.mark.anyio
async def test_stt_sends_inline_audio_with_vocabulary_and_language():
    response = types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=[types.Part(text=" Why is KV cache linear? ")]))]
    )
    models = FakeModels(response=response)
    stt = GeminiSTT(fake_client(models), "gemini-3.5-transcribe", default_language_codes=["en-US"])
    out = await stt.transcribe(b"RIFF....", "audio/wav", custom_vocabulary=["KV cache", "prefill"])
    call = models.calls[0]
    assert out.text == "Why is KV cache linear?"
    assert call["model"] == "gemini-3.5-transcribe"
    assert call["contents"][0].inline_data.mime_type == "audio/wav"
    cfg = call["config"].audio_transcription_config
    assert cfg.custom_vocabulary == ["KV cache", "prefill"] and cfg.language_codes == ["en-US"]


def test_transcription_config_omits_unset_fields():
    cfg = transcription_config(None, None).audio_transcription_config
    assert cfg.custom_vocabulary is None and cfg.language_codes is None


@pytest.mark.anyio
async def test_stt_wraps_vendor_errors():
    class Boom(FakeModels):
        async def generate_content(self, **kw):
            raise RuntimeError("429 quota")

    with pytest.raises(SpeechError, match="429"):
        await GeminiSTT(fake_client(Boom()), "m").transcribe(b"x", "audio/wav")


# TTS


def test_tts_request_puts_style_in_speech_metadata_not_text():
    contents, config = tts_request("Decode is memory bound.", "calm", "Kore")
    part = contents[0].parts[0]
    assert part.text == "Decode is memory bound."  # verbatim transcript only
    assert part.speech_metadata.style == "calm"
    assert config.response_modalities == ["AUDIO"]
    assert config.speech_config.voice_config.voice == "Kore"
    assert tts_request("x", None, "Kore")[0][0].parts[0].speech_metadata is None


@pytest.mark.anyio
async def test_tts_streams_pcm_chunks():
    pcm = b"\x01\x00" * 2400
    models = FakeModels(chunks=[_audio_chunk(pcm), types.GenerateContentResponse(candidates=[]), _audio_chunk(pcm)])
    tts = GeminiTTS(fake_client(models), "gemini-3.8-flash-lite-tts", "Kore", default_style="warm")
    chunks = [c async for c in tts.synthesize("hello there")]
    assert [c.pcm for c in chunks] == [pcm, pcm] and chunks[0].sample_rate == 24000
    assert chunks[0].duration_ms == pytest.approx(100.0)
    assert models.calls[0]["contents"][0].parts[0].speech_metadata.style == "warm"


def test_audio_from_chunk_handles_wav_and_other_rates():
    pcm = b"\x02\x00" * 100
    assert audio_from_chunk(_audio_chunk(make_wav(pcm, 16000), "audio/wav")).sample_rate == 16000
    assert audio_from_chunk(_audio_chunk(make_wav(pcm, 16000), "audio/wav")).pcm == pcm
    assert audio_from_chunk(_audio_chunk(pcm, "audio/L16;rate=16000")).sample_rate == 16000
    assert audio_from_chunk(types.GenerateContentResponse(candidates=[])) is None


def test_wav_helpers():
    pcm = bytes(range(200))
    assert split_wav(make_wav(pcm, 22050)) == (pcm, 22050)
    assert rate_from_mime("audio/L16;codec=pcm;rate=24000", 1) == 24000
    assert rate_from_mime(None, 8000) == 8000
    with pytest.raises(SpeechError):
        split_wav(b"not a wav file at all")


# factory


def test_factory_requires_key_and_models():
    with pytest.raises(SpeechError, match="GEMINI_API_KEY"):
        build_stt(Settings(_env_file=None, stt_model="gemini-3.5-transcribe"))
    with pytest.raises(SpeechError, match="TTS_MODEL"):
        build_tts(Settings(_env_file=None, gemini_api_key="k"))
    with pytest.raises(SpeechError, match="unknown"):
        build_tts(Settings(_env_file=None, tts_provider="nope"))


def test_factory_builds_v1beta_clients():
    s = Settings(_env_file=None, gemini_api_key="k", stt_model="gemini-3.5-transcribe",
                 tts_model="gemini-3.8-flash-lite-tts")
    stt, tts = build_stt(s), build_tts(s)
    assert stt.model == "gemini-3.5-transcribe" and tts.model == "gemini-3.8-flash-lite-tts"
    for adapter in (stt, tts):
        assert adapter.client._api_client._http_options.api_version == "v1beta"


# barge-in timeline


def test_heard_text_whole_and_partial_sentences():
    t = SpokenTimeline()
    t.add_audio(0, "Decode reads every weight.", 600)
    t.add_audio(0, "Decode reads every weight.", 600)  # second chunk, same sentence
    t.add_audio(1, "That traffic sets the speed of decoding.", 1400)
    assert t.total_ms == 2600
    assert t.heard_text(0) == ""
    assert t.heard_text(600) == "Decode reads"
    assert t.heard_text(1200) == "Decode reads every weight."
    assert t.heard_text(1900) == "Decode reads every weight. That traffic sets"
    assert t.heard_text(10_000) == t.full_text


@pytest.mark.anyio
async def test_stt_and_tts_timeouts_raise_retryable_speech_error(monkeypatch):
    import asyncio
    from backend.speech import gemini as gemini_speech

    monkeypatch.setattr(gemini_speech, "RETRY_DELAYS", (0.0, 0.0))

    class HungModels(FakeModels):
        async def generate_content(self, **kw):
            await asyncio.sleep(5)

        async def generate_content_stream(self, **kw):
            await asyncio.sleep(5)

    with pytest.raises(SpeechError) as stt_err:
        await GeminiSTT(fake_client(HungModels()), "m", timeout_s=0.02).transcribe(b"x", "audio/wav")
    assert stt_err.value.retryable

    with pytest.raises(SpeechError) as tts_err:
        async for _ in GeminiTTS(fake_client(HungModels()), "m", "Kore", timeout_s=0.02).synthesize("hi"):
            pass
    assert tts_err.value.retryable
