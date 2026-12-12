"""Snapshot archive manager bridging .dw_snap files and SQLite metadata."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ..simulation.models import WorldState
from ..simulation.snapshot import load_snapshot, save_snapshot
from ..simulation.terrain import TerrainData
from .metadata_repo import MetadataRepository


class SnapshotStore:
    """Persists deterministic .dw_snap checkpoints and indexes them in metadata_repo."""

    def __init__(self, metadata_repo: MetadataRepository, runs_dir: Path) -> None:
        self.metadata_repo = metadata_repo
        self.runs_dir = Path(runs_dir)

    def save(self, run_id: str, state: WorldState, kind: str = "manual") -> dict[str, Any]:
        snap_dir = self.runs_dir / run_id / "snapshots"
        snap_path = snap_dir / f"tick_{state.tick:06d}_{kind}.dw_snap"
        state_hash = save_snapshot(state, snap_path)
        snapshot_id = f"snap_{run_id}_{state.tick:06d}_{kind}"
        return self.metadata_repo.record_snapshot(
            snapshot_id=snapshot_id,
            run_id=run_id,
            tick=state.tick,
            kind=kind,
            state_hash=state_hash,
            file_path=snap_path.as_posix(),
        )

    def load(self, snapshot_id: str, terrain: TerrainData | None = None) -> tuple[dict[str, Any], WorldState]:
        meta = self.metadata_repo.get_snapshot(snapshot_id)
        if meta is None:
            raise KeyError(f"Unknown snapshot_id: {snapshot_id!r}")
        state = load_snapshot(Path(meta["file_path"]), terrain=terrain)
        return meta, state
