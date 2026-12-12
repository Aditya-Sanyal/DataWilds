"""Buffered Arrow/Parquet lakehouse writer and race-free unified DuckDB query runner."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import duckdb
import numpy as np
import pyarrow.parquet as pq

from ..simulation.models import TickEvents
from ..simulation.terrain import TerrainData
from .schemas import TABLE_SCHEMAS, rows_to_arrow_table


def _to_python_value(val: Any) -> Any:
    if isinstance(val, np.ndarray):
        return [_to_python_value(x) for x in val.tolist()]
    if isinstance(val, np.generic):
        return val.item()
    if isinstance(val, list):
        return [_to_python_value(x) for x in val]
    return val


class RunEventLake:
    """Manages hot in-memory Arrow buffers, 25-tick Parquet flushes, and DuckDB unified views."""

    def __init__(self, run_dir: Path, flush_interval: int = 25) -> None:
        self.run_dir = Path(run_dir)
        self.events_dir = self.run_dir / "events"
        self.flush_interval = flush_interval
        self._lock = threading.Lock()
        self._hot_rows: dict[str, list[dict[str, Any]]] = {name: [] for name in TABLE_SCHEMAS}
        self._flushed_files: dict[str, list[str]] = {name: [] for name in TABLE_SCHEMAS}
        self._part_seq = 0
        self._ticks_since_flush = 0

        for name in TABLE_SCHEMAS:
            table_dir = self.events_dir / name
            table_dir.mkdir(parents=True, exist_ok=True)
            existing = sorted(p.as_posix() for p in table_dir.glob("part_*.parquet"))
            self._flushed_files[name] = existing
            if existing:
                # Resume part sequence safely beyond existing files
                max_seq = max(int(Path(p).stem.split("_")[1]) for p in existing)
                self._part_seq = max(self._part_seq, max_seq + 1)

    def save_terrain(self, terrain: TerrainData) -> Path:
        """Persist static seeded terrain arrays for this run."""
        self.run_dir.mkdir(parents=True, exist_ok=True)
        out_path = self.run_dir / "terrain.npz"
        tmp_path = self.run_dir / "terrain.npz.tmp"
        with open(tmp_path, "wb") as fh:
            np.savez_compressed(
                fh,
                height=terrain.height,
                grad_x=terrain.grad_x,
                grad_z=terrain.grad_z,
                energy_max=terrain.energy_max,
            )
        tmp_path.replace(out_path)
        return out_path

    def append_tick(self, events: TickEvents) -> bool:
        """Buffer tick event rows and flush atomically every ``flush_interval`` ticks."""
        with self._lock:
            self._hot_rows["organism_ticks"].extend(events.organism_rows)
            self._hot_rows["tendril_flows"].extend(events.tendril_rows)
            self._hot_rows["interventions"].extend(events.intervention_rows)
            self._hot_rows["reef_summary"].append(events.reef_summary)
            self._ticks_since_flush += 1
            if self._ticks_since_flush >= self.flush_interval:
                self._flush_locked()
                return True
            return False

    def flush(self) -> int:
        """Flush all currently buffered hot rows to atomic zstd Parquet part files."""
        with self._lock:
            return self._flush_locked()

    def _flush_locked(self) -> int:
        if all(not rows for rows in self._hot_rows.values()):
            self._ticks_since_flush = 0
            return 0

        seq = self._part_seq
        written = 0
        for table_name, rows in self._hot_rows.items():
            if not rows:
                continue
            arrow_tbl = rows_to_arrow_table(table_name, rows)
            table_dir = self.events_dir / table_name
            final_path = table_dir / f"part_{seq:04d}.parquet"
            tmp_path = table_dir / f"part_{seq:04d}.parquet.tmp"
            pq.write_table(arrow_tbl, tmp_path, compression="zstd")
            tmp_path.replace(final_path)
            self._flushed_files[table_name].append(final_path.as_posix())
            self._hot_rows[table_name] = []
            written += 1

        self._part_seq += 1
        self._ticks_since_flush = 0
        return written

    def query_unified(self, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
        """Execute read-only SQL against unified HotArrowBuffer + Parquet views in DuckDB."""
        with self._lock:
            hot_snapshot = {name: list(rows) for name, rows in self._hot_rows.items()}
            files_snapshot = {name: list(paths) for name, paths in self._flushed_files.items()}

        con = duckdb.connect(":memory:")
        try:
            for table_name in TABLE_SCHEMAS:
                hot_tbl = rows_to_arrow_table(table_name, hot_snapshot[table_name])
                hot_alias = f"hot_{table_name}"
                con.register(hot_alias, hot_tbl)

                flushed_paths = files_snapshot[table_name]
                if flushed_paths:
                    paths_sql = ", ".join(f"'{p}'" for p in flushed_paths)
                    con.execute(
                        f"""
                        CREATE OR REPLACE TEMP VIEW v_{table_name} AS
                        SELECT * FROM read_parquet([{paths_sql}])
                        UNION ALL
                        SELECT * FROM {hot_alias}
                        """
                    )
                else:
                    con.execute(
                        f"CREATE OR REPLACE TEMP VIEW v_{table_name} AS SELECT * FROM {hot_alias}"
                    )

            cur = con.execute(sql, params or [])
            cols = [desc[0] for desc in cur.description]
            return [
                {col: _to_python_value(val) for col, val in zip(cols, row)}
                for row in cur.fetchall()
            ]
        finally:
            con.close()
