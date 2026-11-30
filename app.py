import os

os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("ORT_NUM_THREADS", "4")

from contextlib import asynccontextmanager, closing
from datetime import datetime, time, timedelta, timezone
import io
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import threading
import urllib.request
from uuid import UUID

import edge_tts
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import BaseModel, Field
import soundfile as sf
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
MODELS_DIR = DATA / "models"
KOKORO_DIR = MODELS_DIR / "kokoro"
IST = timezone(timedelta(hours=5, minutes=30))

STT_MODEL = os.getenv("BHOJAN_STT_MODEL", "small")
STT_THREADS = min(4, os.cpu_count() or 4)
TTS_VOICE = os.getenv("BHOJAN_TTS_VOICE", "hf_alpha")
EDGE_VOICE = os.getenv("BHOJAN_EDGE_VOICE", "hi-IN-SwaraNeural")

KOKORO_MODEL_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx"
)
KOKORO_VOICES_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"
)

MAX_AUDIO_BYTES = 15 * 1024 * 1024
HINDI_PROMPT = "आज खिचड़ी चखी। दाल, चावल, रोटी। रमेश ने मुझे ₹500 दिए।"
ENGLISH_PROMPT = "Ramesh gave me ₹500. Ramesh ne mujhe ₹500 diye."
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")

_stt_model = None
_stt_lock = threading.Lock()
_kokoro_bundle = None
_kokoro_lock = threading.Lock()


def _get_stt_model():
    """Load and cache faster-whisper model optimized for low-latency CPU inference."""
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
                cpu_threads=STT_THREADS,
                download_root=str(MODELS_DIR),
            )
    return _stt_model


def _download_file(url: str, dest: Path) -> None:
    """Atomically download a model file into the persistent volume."""
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest.with_suffix(dest.suffix + ".part")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Bhojan-Bol/1.0"})
        with urllib.request.urlopen(req, timeout=180) as resp, open(tmp_path, "wb") as out:
            while chunk := resp.read(1024 * 256):
                out.write(chunk)
        os.replace(tmp_path, dest)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _get_kokoro():
    """Load and cache Kokoro-82M ONNX + Tokenizer for Hindi & English."""
    global _kokoro_bundle
    if _kokoro_bundle is not None:
        return _kokoro_bundle
    with _kokoro_lock:
        if _kokoro_bundle is None:
            from kokoro_onnx import Kokoro
            from kokoro_onnx.tokenizer import Tokenizer

            model_path = KOKORO_DIR / "kokoro-v1.0.onnx"
            voices_path = KOKORO_DIR / "voices-v1.0.bin"
            _download_file(KOKORO_MODEL_URL, model_path)
            _download_file(KOKORO_VOICES_URL, voices_path)
            _kokoro_bundle = (Kokoro(str(model_path), str(voices_path)), Tokenizer())
    return _kokoro_bundle


def _warm_cached_models() -> None:
    """Preload already-cached voice models in background so first click has zero cold start."""
    try:
        if (MODELS_DIR / f"models--Systran--faster-whisper-{STT_MODEL}").exists():
            _get_stt_model()
    except Exception:
        pass
    try:
        if (KOKORO_DIR / "kokoro-v1.0.onnx").exists() and (KOKORO_DIR / "voices-v1.0.bin").exists():
            _get_kokoro()
    except Exception:
        pass


def _load_audio_16k(audio_path: str) -> np.ndarray:
    """Decode browser audio into 16kHz mono float32 PCM via ffmpeg."""
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-threads",
        "2",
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


def _transcribe_file(audio_path: str, lang_hint: str = "auto") -> tuple[str, str]:
    """Transcribe Hindi, English, or Hinglish speech with fast greedy decoding."""
    audio = _load_audio_16k(audio_path)
    model = _get_stt_model()
    language = lang_hint if lang_hint in {"hi", "en"} else None
    prompt = HINDI_PROMPT if language == "hi" else ENGLISH_PROMPT
    segments, info = model.transcribe(
        audio,
        language=language,
        task="transcribe",
        beam_size=1,
        best_of=1,
        condition_on_previous_text=False,
        vad_filter=False,
        initial_prompt=prompt,
    )
    text = " ".join(seg.text.strip() for seg in segments if seg.text.strip())
    return text.strip(), getattr(info, "language", language or "auto")


def _synthesize_kokoro(phrase: str, lang_hint: str = "auto") -> bytes:
    """Synthesize Hindi or English speech locally using one consistent Kokoro-82M voice."""
    kokoro, tokenizer = _get_kokoro()
    parts = [p.strip() for p in re.split(r"([\u0900-\u097F][\u0900-\u097F\s।,?!-]*)", phrase) if p.strip()]
    if not parts:
        parts = [phrase]
    audio_chunks = []
    sample_rate = 24000
    for part in parts:
        seg_lang = "hi" if (DEVANAGARI_RE.search(part) or (lang_hint == "hi" and not re.search(r"[A-Za-z]", part))) else "en-us"
        phonemes = tokenizer.phonemize(part, lang=seg_lang)
        if not phonemes.strip():
            continue
        samples, sample_rate = kokoro.create(
            phonemes, voice=TTS_VOICE, speed=1.0, is_phonemes=True
        )
        audio_chunks.append(samples)
    if not audio_chunks:
        raise RuntimeError("Empty audio generated")
    combined = np.concatenate(audio_chunks) if len(audio_chunks) > 1 else audio_chunks[0]
    wav_buf = io.BytesIO()
    sf.write(wav_buf, combined, sample_rate, format="WAV")
    return wav_buf.getvalue()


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
    threading.Thread(target=_warm_cached_models, daemon=True).start()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


class Entry(BaseModel):
    id: UUID
    text: str = Field(min_length=1, max_length=2000)


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    lang: str = Field(default="auto", pattern="^(auto|hi|en)$")


@app.get("/api/voice-info")
def voice_info():
    return {
        "stt_model": f"faster-whisper ({STT_MODEL})",
        "tts_model": f"Kokoro-82M ({TTS_VOICE})",
        "stt_loaded": _stt_model is not None,
        "tts_loaded": _kokoro_bundle is not None,
    }


@app.post("/api/stt")
async def speech_to_text(
    file: UploadFile = File(...),
    lang: str = Form("auto"),
):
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
        text, detected = await run_in_threadpool(_transcribe_file, tmp_path, lang)
        return {"text": text, "model": STT_MODEL, "language": detected}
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

    try:
        wav_bytes = await run_in_threadpool(_synthesize_kokoro, phrase, payload.lang)
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Cache-Control": "no-store"},
        )
    except Exception:
        buffer = io.BytesIO()
        try:
            communicate = edge_tts.Communicate(phrase, EDGE_VOICE)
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


@app.get("/api/recent")
def recent(limit: int = Query(default=3, ge=1, le=20)):
    with closing(database()) as connection:
        rows = connection.execute("""SELECT id, text, created FROM entries
            ORDER BY created DESC, rowid DESC LIMIT ?
        """, (limit,))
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


@app.delete("/api/entries/{entry_id}")
def remove(entry_id: UUID):
    key = str(entry_id)
    with closing(database()) as connection, connection:
        cursor = connection.execute("DELETE FROM entries WHERE id = ?", (key,))
        if cursor.rowcount == 0:
            raise HTTPException(404, "Entry not found")
        return {"deleted": key}


app.mount("/", StaticFiles(directory=ROOT / "static", html=True), name="register")
