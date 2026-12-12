"""Buffered Parquet flushes, DuckDB hot/cold union continuity, and SQLite lineage tests."""

from __future__ import annotations

from pathlib import Path

from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.models import Intervention, WorldConfig
from datawilds.storage.lakehouse import RunEventLake
from datawilds.storage.metadata_repo import SQLiteMetadataRepo
from datawilds.storage.snapshot_store import SnapshotStore


def test_hot_cold_flush_boundary_continuity(tmp_path: Path) -> None:
    """DuckDB unified views must return continuous, duplicate-free ticks across 25-tick flushes."""
    engine = SimulationEngine()
    state = engine.create_initial_world(WorldConfig(seed=42), bootstrap_starter_reef=True)
    lake = RunEventLake(tmp_path / "runs" / "run_test", flush_interval=25)

    # Ticks 1..24: everything stays in HotArrowBuffer
    for t in range(1, 25):
        actions = [Intervention(action_type="place_nudge", x=1.5, z=5.5)] if t == 10 else []
        ev = engine.step(state, actions)
        flushed = lake.append_tick(ev)
        assert not flushed

    assert list((tmp_path / "runs" / "run_test" / "events" / "reef_summary").glob("*.parquet")) == []
    pre_flush_ticks = [
        r["tick"] for r in lake.query_unified("SELECT tick FROM v_reef_summary ORDER BY tick")
    ]
    assert pre_flush_ticks == list(range(1, 25))

    # Tick 25 triggers first atomic flush -> part_0000.parquet
    flushed_25 = lake.append_tick(engine.step(state))
    assert flushed_25
    assert (tmp_path / "runs" / "run_test" / "events" / "reef_summary" / "part_0000.parquet").exists()

    # Ticks 26..55 -> part_0001.parquet at tick 50 + ticks 51..55 in hot buffer
    for _ in range(26, 56):
        lake.append_tick(engine.step(state))

    assert (tmp_path / "runs" / "run_test" / "events" / "reef_summary" / "part_0001.parquet").exists()

    all_ticks = [
        r["tick"] for r in lake.query_unified("SELECT tick FROM v_reef_summary ORDER BY tick")
    ]
    assert all_ticks == list(range(1, 56))

    # Verify organism_ticks hist_8 list<float32>(8) survives Parquet + Hot Arrow UNION ALL
    org_rows = lake.query_unified(
        "SELECT tick, hist_8 FROM v_organism_ticks WHERE organism_id = 'org_0001' AND tick IN (24, 25, 26, 49, 50, 51, 55) ORDER BY tick"
    )
    assert [r["tick"] for r in org_rows] == [24, 25, 26, 49, 50, 51, 55]
    for r in org_rows:
        assert len(r["hist_8"]) == 8
        assert abs(sum(r["hist_8"]) - 1.0) < 1e-4

    # Verify intervention row flushed & queried seamlessly
    iv_rows = lake.query_unified("SELECT tick, action_type FROM v_interventions")
    assert iv_rows == [{"tick": 10, "action_type": "place_nudge"}]


def test_sqlite_run_and_fork_lineage(tmp_path: Path) -> None:
    """SQLite metadata repo and SnapshotStore must persist runs, configs, and fork parents."""
    repo = SQLiteMetadataRepo(tmp_path / "metadata.db")
    snap_store = SnapshotStore(repo, tmp_path / "runs")

    parent_row = repo.create_run(
        run_id="run_parent",
        name="Baseline",
        mode="progression",
        seed=42,
        config={"seed": 42, "grid_size": 64},
    )
    assert parent_row["run_id"] == "run_parent"
    assert parent_row["parent_run_id"] is None

    engine = SimulationEngine()
    state = engine.create_initial_world(WorldConfig(seed=42), bootstrap_starter_reef=True)
    for _ in range(10):
        engine.step(state)

    snap_meta = snap_store.save("run_parent", state, kind="manual")
    assert snap_meta["tick"] == 10
    _, restored = snap_store.load(snap_meta["snapshot_id"])
    assert restored.compute_state_hash() == snap_meta["state_hash"]

    child_row = repo.create_run(
        run_id="run_child",
        name="Fork Experiment",
        mode="progression",
        seed=42,
        config={"seed": 42, "grid_size": 64},
        parent_run_id="run_parent",
        fork_tick=10,
        current_tick=10,
    )
    assert child_row["parent_run_id"] == "run_parent"
    assert child_row["fork_tick"] == 10
    assert len(repo.list_runs()) == 2
