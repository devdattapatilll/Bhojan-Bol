from contextlib import asynccontextmanager, closing
from datetime import datetime, time, timedelta, timezone
import io
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import threading
from uuid import UUID

import edge_tts
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
MODELS_DIR = DATA / "models"
IST = timezone(timedelta(hours=5, minutes=30))
STT_MODEL = os.getenv("BHOJAN_STT_MODEL", "small")
TTS_VOICE = os.getenv("BHOJAN_TTS_VOICE", "hi-IN-SwaraNeural")
MAX_AUDIO_BYTES = 15 * 1024 * 1024
HINDI_PROMPT = (
    "आज खिचड़ी चखी। दाल, चावल, रोटी, सब्जी, हलवा, दलिया। "
    "दर्ज करो, बदलें, रद्द करो, आज की टिप्पणी सुनाओ।"
)

_stt_model = None
_stt_lock = threading.Lock()


def _get_stt_model():
    """Lazily load and cache the local faster-whisper model on first request."""
    global _stt_model
    if _stt_model is not None:
        return _stt_model
    with _stt_lock:
        if _stt_model is None:
            from faster_whisper import WhisperModel

            MODELS_DIR.mkdir(parents=True, exist_ok=True)
            _stt_model = WhisperModel(
                STT_MODEL,
                device="cpu",
                compute_type="int8",
                download_root=str(MODELS_DIR),
            )
    return _stt_model


def _load_audio_16k(audio_path: str) -> np.ndarray:
    """Decode browser audio into 16kHz mono float32 PCM via ffmpeg."""
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-threads",
        "0",
        "-i",
        audio_path,
        "-f",
        "f32le",
        "-ac",
        "1",
        "-acodec",
        "pcm_f32le",
        "-ar",
        "16000",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"Audio decode failed: {err or 'empty output'}")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def _transcribe_file(audio_path: str) -> tuple[str, str]:
    """Run Hindi speech-to-text transcription on an audio file path."""
    audio = _load_audio_16k(audio_path)
    model = _get_stt_model()
    segments, info = model.transcribe(
        audio,
        language="hi",
        task="transcribe",
        beam_size=5,
        vad_filter=True,
        initial_prompt=HINDI_PROMPT,
    )
    text = " ".join(seg.text.strip() for seg in segments if seg.text.strip())
    return text.strip(), getattr(info, "language", "hi")


def database():
    connection = sqlite3.connect(DATA / "register.sqlite", timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


@asynccontextmanager
async def lifespan(app):
    DATA.mkdir(exist_ok=True)
    with closing(database()) as connection, connection:
        connection.execute("""CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY, text TEXT NOT NULL, created TEXT NOT NULL
        )""")
        connection.execute("CREATE INDEX IF NOT EXISTS recorded ON entries(created)")
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


class Entry(BaseModel):
    id: UUID
    text: str = Field(min_length=1, max_length=2000)


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@app.get("/api/voice-info")
def voice_info():
    return {
        "stt_model": f"faster-whisper ({STT_MODEL})",
        "tts_voice": f"edge-tts ({TTS_VOICE})",
        "stt_loaded": _stt_model is not None,
    }


@app.post("/api/stt")
async def speech_to_text(file: UploadFile = File(...)):
    payload = await file.read()
    if not payload:
        raise HTTPException(422, "Empty audio payload")
    if len(payload) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "Audio clip exceeds 15 MB limit")

    suffix = Path(file.filename or "clip.webm").suffix or ".webm"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(payload)
            tmp_path = tmp.name
        text, language = await run_in_threadpool(_transcribe_file, tmp_path)
        return {"text": text, "model": STT_MODEL, "language": language}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, f"STT unavailable: {exc}") from exc
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)


@app.post("/api/tts")
async def text_to_speech(payload: TtsRequest):
    phrase = payload.text.strip()
    if not phrase:
        raise HTTPException(422, "Empty speech text")
    buffer = io.BytesIO()
    try:
        communicate = edge_tts.Communicate(phrase, TTS_VOICE)
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                buffer.write(chunk["data"])
    except Exception as exc:
        raise HTTPException(503, f"TTS unavailable: {exc}") from exc

    audio_bytes = buffer.getvalue()
    if not audio_bytes:
        raise HTTPException(503, "TTS returned empty audio")
    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/today")
def today():
    midnight = datetime.combine(datetime.now(IST).date(), time(), tzinfo=IST)
    bounds = [moment.astimezone(timezone.utc).isoformat()
              for moment in (midnight, midnight + timedelta(days=1))]
    with closing(database()) as connection:
        rows = connection.execute("""SELECT id, text, created FROM entries
            WHERE created >= ? AND created < ? ORDER BY created DESC, rowid DESC
        """, bounds)
        return [dict(row) for row in rows]


@app.post("/api/entries")
def save(entry: Entry):
    note = entry.text.strip()
    if not note:
        raise HTTPException(422, "Empty observation")
    key = str(entry.id)
    timestamp = datetime.now(timezone.utc).isoformat()
    with closing(database()) as connection, connection:
        connection.execute("""INSERT INTO entries (id, text, created) VALUES (?, ?, ?)
            ON CONFLICT(id) DO NOTHING""", (key, note, timestamp))
        row = connection.execute("SELECT * FROM entries WHERE id = ?", (key,)).fetchone()
        if row["text"] != note:
            raise HTTPException(409, "This entry was already confirmed with different text")
        return dict(row)


app.mount("/", StaticFiles(directory=ROOT / "static", html=True), name="register")
