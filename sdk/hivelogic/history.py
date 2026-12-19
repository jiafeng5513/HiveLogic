"""Read a content-addressed snapshot without opening a network connection."""

import json
import sqlite3
from contextlib import closing
from hashlib import sha256
from pathlib import Path


def read_snapshot(path: Path, snapshot_id: str) -> dict:
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute(
            "SELECT payload FROM snapshots WHERE id=?", (snapshot_id,)
        ).fetchone()
    if row is None or sha256(row[0].encode()).hexdigest() != snapshot_id:
        raise ValueError("本地行情快照缺失或校验失败")
    return json.loads(row[0])
