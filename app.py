from contextlib import asynccontextmanager, closing
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
import sqlite3
from uuid import UUID

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
IST = timezone(timedelta(hours=5, minutes=30))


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
