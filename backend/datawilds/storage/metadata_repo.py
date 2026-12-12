"""Run, configuration, and snapshot metadata repository backed by SQLite."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol

DDL_STATEMENTS = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS runs (
    run_id          TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    mode            TEXT NOT NULL CHECK (mode IN ('progression', 'sandbox')),
    seed            INTEGER NOT NULL,
    parent_run_id   TEXT REFERENCES runs(run_id),
    fork_tick       INTEGER,
    current_tick    INTEGER NOT NULL DEFAULT 0,
    maturity_stage  INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('active', 'paused', 'archived')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_configs (
    run_id           TEXT PRIMARY KEY REFERENCES runs(run_id) ON DELETE CASCADE,
    grid_size        INTEGER NOT NULL DEFAULT 64,
    shock_intensity  REAL NOT NULL DEFAULT 1.0,
    infinite_biomass INTEGER NOT NULL DEFAULT 0,
    config_json      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
    snapshot_id     TEXT PRIMARY KEY,
    run_id          TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
    tick            INTEGER NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('auto', 'manual', 'pre_fork')),
    state_hash      TEXT NOT NULL,
    file_path       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    UNIQUE(run_id, tick, kind)
);

CREATE INDEX IF NOT EXISTS idx_runs_parent ON runs(parent_run_id);
CREATE INDEX IF NOT EXISTS idx_snapshots_run_tick ON snapshots(run_id, tick);
"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class MetadataRepository(Protocol):
    """Persistence interface for run metadata and checkpoint indexing."""

    def create_run(
        self,
        run_id: str,
        name: str,
        mode: str,
        seed: int,
        config: dict[str, Any],
        parent_run_id: str | None = None,
        fork_tick: int | None = None,
        current_tick: int = 0,
        maturity_stage: int = 0,
    ) -> dict[str, Any]: ...

    def get_run(self, run_id: str) -> dict[str, Any] | None: ...
    def list_runs(self) -> list[dict[str, Any]]: ...
    def update_run_progress(
        self, run_id: str, current_tick: int, maturity_stage: int, status: str
    ) -> None: ...
    def record_snapshot(
        self, snapshot_id: str, run_id: str, tick: int, kind: str, state_hash: str, file_path: str
    ) -> dict[str, Any]: ...
    def list_snapshots(self, run_id: str) -> list[dict[str, Any]]: ...
    def get_snapshot(self, snapshot_id: str) -> dict[str, Any] | None: ...


class SQLiteMetadataRepo:
    """Thread-safe short-lived SQLite connection wrapper using WAL mode."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = self._connect()
        try:
            conn.executescript(DDL_STATEMENTS)
            conn.commit()
        finally:
            conn.close()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def create_run(
        self,
        run_id: str,
        name: str,
        mode: str,
        seed: int,
        config: dict[str, Any],
        parent_run_id: str | None = None,
        fork_tick: int | None = None,
        current_tick: int = 0,
        maturity_stage: int = 0,
    ) -> dict[str, Any]:
        now = _utc_now()
        conn = self._connect()
        try:
            conn.execute(
                """
                INSERT INTO runs (
                    run_id, name, mode, seed, parent_run_id, fork_tick,
                    current_tick, maturity_stage, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paused', ?, ?)
                """,
                (run_id, name, mode, seed, parent_run_id, fork_tick, current_tick, maturity_stage, now, now),
            )
            conn.execute(
                """
                INSERT INTO run_configs (run_id, grid_size, shock_intensity, infinite_biomass, config_json)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    int(config.get("grid_size", 64)),
                    float(config.get("shock_intensity", 1.0)),
                    1 if config.get("infinite_biomass", False) else 0,
                    json.dumps(config, sort_keys=True),
                ),
            )
            conn.commit()
        finally:
            conn.close()

        row = self.get_run(run_id)
        assert row is not None
        return row

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        conn = self._connect()
        try:
            cur = conn.execute(
                """
                SELECT r.*, c.grid_size, c.shock_intensity, c.infinite_biomass, c.config_json
                FROM runs r
                JOIN run_configs c ON c.run_id = r.run_id
                WHERE r.run_id = ?
                """,
                (run_id,),
            )
            row = cur.fetchone()
            return dict(row) if row is not None else None
        finally:
            conn.close()

    def list_runs(self) -> list[dict[str, Any]]:
        conn = self._connect()
        try:
            cur = conn.execute(
                """
                SELECT r.*, c.grid_size, c.shock_intensity, c.infinite_biomass
                FROM runs r
                JOIN run_configs c ON c.run_id = r.run_id
                ORDER BY r.created_at DESC
                """
            )
            return [dict(r) for r in cur.fetchall()]
        finally:
            conn.close()

    def update_run_progress(
        self, run_id: str, current_tick: int, maturity_stage: int, status: str
    ) -> None:
        conn = self._connect()
        try:
            conn.execute(
                """
                UPDATE runs
                SET current_tick = ?, maturity_stage = ?, status = ?, updated_at = ?
                WHERE run_id = ?
                """,
                (current_tick, maturity_stage, status, _utc_now(), run_id),
            )
            conn.commit()
        finally:
            conn.close()

    def record_snapshot(
        self, snapshot_id: str, run_id: str, tick: int, kind: str, state_hash: str, file_path: str
    ) -> dict[str, Any]:
        now = _utc_now()
        conn = self._connect()
        try:
            conn.execute(
                """
                INSERT INTO snapshots (snapshot_id, run_id, tick, kind, state_hash, file_path, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(run_id, tick, kind) DO UPDATE SET
                    state_hash = excluded.state_hash,
                    file_path = excluded.file_path,
                    created_at = excluded.created_at
                """,
                (snapshot_id, run_id, tick, kind, state_hash, file_path, now),
            )
            conn.commit()
            cur = conn.execute(
                "SELECT * FROM snapshots WHERE run_id = ? AND tick = ? AND kind = ?",
                (run_id, tick, kind),
            )
            row = cur.fetchone()
            assert row is not None
            return dict(row)
        finally:
            conn.close()

    def list_snapshots(self, run_id: str) -> list[dict[str, Any]]:
        conn = self._connect()
        try:
            cur = conn.execute(
                "SELECT * FROM snapshots WHERE run_id = ? ORDER BY tick DESC, created_at DESC",
                (run_id,),
            )
            return [dict(r) for r in cur.fetchall()]
        finally:
            conn.close()

    def get_snapshot(self, snapshot_id: str) -> dict[str, Any] | None:
        conn = self._connect()
        try:
            cur = conn.execute("SELECT * FROM snapshots WHERE snapshot_id = ?", (snapshot_id,))
            row = cur.fetchone()
            return dict(row) if row is not None else None
        finally:
            conn.close()
