import asyncio
import base64
import json
import os
import tempfile
import time
from deepgram import (
    DeepgramClient,
    LiveTranscriptionEvents,
    LiveOptions,
)
from app.core.config import settings

# How often the local faster-whisper fallback transcribes buffered audio.
_FALLBACK_FLUSH_SECONDS = 5.0


async def _receive_audio(websocket, timeout=None):
    """Receive one audio chunk from the client WebSocket.

    Returns ``(data, channel)`` or ``None`` when the client disconnects.

    Accepts raw binary frames (the browser mic path, channel ``"mic"``)
    and JSON text frames ``{"type": "audio-chunk", "channel": "system",
    "data": <base64>}`` from the desktop loopback capture (F4). Other
    text frames are ignored (empty chunk, mic channel). Using
    ``websocket.receive()`` instead of ``receive_bytes()`` matters: a
    single text frame would otherwise raise inside ``receive_bytes()``
    and kill the whole transcription stream.
    """
    async def _recv():
        msg = await websocket.receive()
        if msg.get("type") == "websocket.disconnect":
            return None
        if msg.get("bytes") is not None:
            return (msg["bytes"], "mic")
        text = msg.get("text")
        if not text:
            return (b"", "mic")
        try:
            frame = json.loads(text)
        except Exception:
            return (b"", "mic")
        if isinstance(frame, dict) and frame.get("type") == "audio-chunk":
            try:
                raw = base64.b64decode(frame.get("data") or "")
            except Exception:
                raw = b""
            return (raw, frame.get("channel") or "system")
        return (b"", "mic")

    if timeout is None:
        return await _recv()
    return await asyncio.wait_for(_recv(), timeout=timeout)


def _transcribe_audio_bytes(model, audio_bytes: bytes, language: str = "en") -> str:
    """Transcribe one audio buffer with faster-whisper (sync; run in a thread).

    The frontend sends MediaRecorder ``audio/webm`` (Opus) chunks, so the
    buffer is written to a temp ``.webm`` file which faster-whisper can
    decode. Returns the transcript text, or "" on any failure.
    """
    fd, path = tempfile.mkstemp(suffix=".webm")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(audio_bytes)
        segments, _info = model.transcribe(path, language=language)
        return " ".join(seg.text.strip() for seg in segments).strip()
    except Exception as e:
        print(f"Warning: faster-whisper transcription failed: {e}")
        return ""
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


class ASRClient:
    def __init__(self):
        self.dg_client = None
        if settings.DEEPGRAM_API_KEY:
            self.dg_client = DeepgramClient(settings.DEEPGRAM_API_KEY)

    async def process_stream(self, websocket, language: str = "en"):
        """
        Connect to Deepgram, receive audio from websocket, send to Deepgram,
        receive transcript from Deepgram, send to websocket.

        ``language`` comes from the user's settings (F17, default "en")
        via the /audio WebSocket query. On Deepgram failure the failover
        ladder runs: Groq Whisper -> OpenAI Whisper -> local faster-whisper.
        """
        if not self.dg_client:
            await self._fallback_cloud_whisper(websocket, language=language)
            return

        try:
            # Create a websocket connection to Deepgram
            dg_connection = self.dg_client.listen.asyncwebsocket.v("1")

            # Buffer for current speaker block
            speaker_buffer = []

            # Channel of the most recent audio chunk ("mic" or "system").
            # The receive loop updates it; transcripts are tagged with it
            # so the UI can tell mic speech from system audio (F4).
            channel_state = {"current": "mic"}

            async def on_message(self, result, **kwargs):
                sentence = result.channel.alternatives[0].transcript
                if len(sentence) == 0:
                    return
                is_final = result.is_final

                # Speaker label, when diarization produced one. Deepgram
                # attaches a `speaker` id to each word; use the first
                # word's speaker for the whole utterance. If no speaker
                # info is present, the field is omitted entirely.
                speaker = None
                try:
                    words = result.channel.alternatives[0].words
                    if words:
                        first_word = words[0]
                        if isinstance(first_word, dict):
                            speaker = first_word.get("speaker")
                        else:
                            speaker = getattr(first_word, "speaker", None)
                except Exception:
                    speaker = None

                payload = {
                    "type": "transcript",
                    "text": sentence,
                    "is_final": is_final,
                    "channel": channel_state["current"],
                }
                if speaker is not None:
                    payload["speaker"] = speaker

                # Send transcript back to frontend
                await websocket.send_text(json.dumps(payload))

                if is_final:
                    pass
                    # We now handle silence-based question detection purely on the frontend
                    # to ensure the full question context is captured.

            async def on_error(self, error, **kwargs):
                print(f"Deepgram Error: {error}")
                # Ideally, trigger fallback here

            dg_connection.on(LiveTranscriptionEvents.Transcript, on_message)
            dg_connection.on(LiveTranscriptionEvents.Error, on_error)

            # NOTE: the Deepgram SDK option is `diarize` (not `diarization`).
            # `diarize=True` enables speaker diarization for nova-2 and
            # makes `speaker` labels available on each transcribed word.
            options = LiveOptions(
                model="nova-2",
                language=language or "en",
                smart_format=True,
                interim_results=True,
                diarize=True,
            )

            await dg_connection.start(options)

            # Receive audio from frontend and send to Deepgram.
            # _receive_audio accepts binary mic frames and JSON
            # channel-tagged system-audio frames (F4); a disconnect
            # ends the loop cleanly instead of raising. The channel tag
            # only moves on a non-empty chunk: an empty keepalive frame
            # must not re-tag the transcript that follows it.
            try:
                while True:
                    chunk = await _receive_audio(websocket)
                    if chunk is None:
                        break
                    data, channel = chunk
                    if data:
                        channel_state["current"] = channel
                        await dg_connection.send(data)
            except Exception:
                pass # Client disconnected
            finally:
                await dg_connection.finish()

        except Exception as e:
            print(f"Deepgram connection failed, trying cloud Whisper failover: {e}")
            await self._fallback_cloud_whisper(websocket, language=language)

    async def _fallback_cloud_whisper(self, websocket, language: str = "en"):
        """Failover rung 2/3 (F3): Groq Whisper, then OpenAI Whisper.

        Buffers audio and transcribes ~5 s chunks via the first cloud
        engine whose key is configured. If neither is configured or both
        fail, drops to the local faster-whisper fallback.
        """
        from app.services.asr.engines import transcribe_groq_whisper, transcribe_openai_whisper

        engines = []
        if settings.GROQ_API_KEY:
            engines.append(("groq", transcribe_groq_whisper))
        if settings.OPENAI_API_KEY:
            engines.append(("openai", transcribe_openai_whisper))
        if not engines:
            await self._fallback_local_whisper(websocket, language=language)
            return

        engine_name, transcribe = engines[0]
        await websocket.send_text(json.dumps({
            "type": "status",
            "message": f"Using {engine_name} Whisper fallback...",
        }))
        audio = bytearray()
        last_flush = time.monotonic()
        last_channel = "mic"
        try:
            while True:
                try:
                    chunk = await _receive_audio(
                        websocket, timeout=_FALLBACK_FLUSH_SECONDS)
                    if chunk is None:
                        break
                    data, channel = chunk
                    if data:
                        last_channel = channel
                    audio.extend(data)
                except asyncio.TimeoutError:
                    pass
                if audio and time.monotonic() - last_flush >= _FALLBACK_FLUSH_SECONDS:
                    last_flush = time.monotonic()
                    chunk = bytes(audio)
                    audio = bytearray()
                    text = ""
                    for name, fn in engines:
                        try:
                            text = await fn(chunk, language=language)
                            break
                        except Exception as e:
                            print(f"Warning: {name} Whisper fallback failed: {e}")
                    if text:
                        await websocket.send_text(json.dumps({
                            "type": "transcript", "text": text.strip(),
                            "is_final": True, "channel": last_channel,
                        }))
        except Exception:
            pass  # Client disconnected.

    async def _fallback_local_whisper(self, websocket, language: str = "en"):
        """
        Fallback for when Deepgram fails or credit expires: transcribe
        locally with faster-whisper ("tiny" model, CPU).

        Audio is buffered and transcribed every ~5 seconds; only the new
        text since the last flush is emitted as a final transcript message.
        The websocket stays alive for the whole session. If faster-whisper
        is not installed, a status message explains how to install it and
        the connection is kept open (audio drained) instead of crashing.
        """
        try:
            from faster_whisper import WhisperModel
        except ImportError:
            await websocket.send_text(json.dumps({
                "type": "status",
                "message": (
                    "Local transcription fallback needs faster-whisper: run "
                    "`pip install faster-whisper` and restart the backend. "
                    "Live transcription is unavailable."
                ),
            }))
            # Keep the websocket alive (drain audio) without crashing.
            try:
                while True:
                    if await _receive_audio(websocket) is None:
                        break
            except Exception:
                pass
            return

        await websocket.send_text(json.dumps({
            "type": "status",
            "message": "Using local faster-whisper fallback..."
        }))

        try:
            model = await asyncio.to_thread(
                WhisperModel, "tiny", device="cpu", compute_type="int8"
            )
        except Exception as e:
            print(f"Warning: could not load faster-whisper model: {e}")
            await websocket.send_text(json.dumps({
                "type": "status",
                "message": f"Could not load local faster-whisper model: {e}",
            }))
            try:
                while True:
                    if await _receive_audio(websocket) is None:
                        break
            except Exception:
                pass
            return

        # Whole-session buffer: MediaRecorder webm chunks after the first
        # lack the EBML header, so only the full buffer from the start is
        # a decodable file. Re-transcribing it each flush and emitting
        # only the new suffix keeps the output correct; the tiny model is
        # fast enough for this fallback path.
        audio = bytearray()
        emitted_text = ""
        last_flush = time.monotonic()
        last_channel = "mic"

        async def flush():
            nonlocal emitted_text, last_flush
            if not audio:
                return
            last_flush = time.monotonic()
            text = await asyncio.to_thread(
                _transcribe_audio_bytes, model, bytes(audio), language
            )
            if not text:
                return
            if emitted_text and text.startswith(emitted_text):
                new_text = text[len(emitted_text):].strip()
            elif emitted_text and emitted_text.startswith(text):
                new_text = ""
            else:
                new_text = text
            if new_text:
                emitted_text = text
                await websocket.send_text(json.dumps({
                    "type": "transcript",
                    "text": new_text,
                    "is_final": True,
                    "channel": last_channel,
                }))

        try:
            while True:
                try:
                    chunk = await _receive_audio(
                        websocket, timeout=_FALLBACK_FLUSH_SECONDS)
                    if chunk is None:
                        break
                    data, channel = chunk
                    if data:
                        last_channel = channel
                    audio.extend(data)
                except asyncio.TimeoutError:
                    pass  # No audio in the window; flush below if due.
                if audio and time.monotonic() - last_flush >= _FALLBACK_FLUSH_SECONDS:
                    await flush()
        except Exception:
            pass  # Client disconnected.
        finally:
            try:
                await flush()
            except Exception:
                pass
