"""Seeded replay determinism and snapshot fork parity tests."""

from __future__ import annotations

from pathlib import Path

from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.models import Intervention, WorldConfig
from datawilds.simulation.snapshot import load_snapshot, save_snapshot


def _run_scripted_session(seed: int = 42, ticks: int = 500) -> tuple[dict[int, str], dict[int, str], object]:
    engine = SimulationEngine()
    cfg = WorldConfig(seed=seed, mode="progression")
    state = engine.create_initial_world(cfg, bootstrap_starter_reef=True)

    checkpoints: dict[int, str] = {}
    rng_checks: dict[int, str] = {}

    for t in range(1, ticks + 1):
        actions: list[Intervention] = []
        if t == 15:
            actions.append(Intervention(action_type="seed_organism", species_id="canopy_bloom", x=10.5, z=2.0))
        elif t == 40 and state.tendrils:
            first_edge = sorted(state.tendrils)[0]
            actions.append(Intervention(action_type="snip_tendril", target_id=first_edge))
        elif t == 80:
            actions.append(Intervention(action_type="place_nudge", x=1.5, z=5.5))
        elif t == 120:
            # Uproot an organism added at tick 15 if alive
            extra = [oid for oid in sorted(state.organisms) if oid > "org_0005"]
            if extra:
                actions.append(Intervention(action_type="uproot", target_id=extra[0]))

        ev = engine.step(state, actions)
        if t in (100, 250, 500):
            checkpoints[t] = state.compute_state_hash()
            rng_checks[t] = ev.reef_summary["rng_checksum"]

    return checkpoints, rng_checks, state


def test_500_tick_bit_exact_replay() -> None:
    """Two independent runs with identical seed and interventions must stay bit-identical."""
    hashes_a, rng_a, _ = _run_scripted_session(seed=42, ticks=500)
    hashes_b, rng_b, _ = _run_scripted_session(seed=42, ticks=500)

    assert hashes_a == hashes_b
    assert rng_a == rng_b


def test_snapshot_fork_bit_parity(tmp_path: Path) -> None:
    """Saving a .dw_snap at tick 250 and resuming to 500 must match uninterrupted tick 500."""
    engine = SimulationEngine()
    cfg = WorldConfig(seed=777, mode="progression")

    # Uninterrupted baseline run 0 -> 500
    base_state = engine.create_initial_world(cfg, bootstrap_starter_reef=True)
    snap_path = tmp_path / "tick_250.dw_snap"
    saved_hash_250 = ""

    for t in range(1, 501):
        actions = [Intervention(action_type="place_nudge", x=2.0, z=4.0)] if t == 50 else []
        engine.step(base_state, actions)
        if t == 250:
            saved_hash_250 = save_snapshot(base_state, snap_path)

    base_hash_500 = base_state.compute_state_hash()

    # Restored fork run 250 -> 500 with no diverging actions
    fork_state = load_snapshot(snap_path)
    assert fork_state.compute_state_hash() == saved_hash_250

    for _ in range(251, 501):
        engine.step(fork_state)

    assert fork_state.compute_state_hash() == base_hash_500


def test_snapshot_fork_divergence_isolation(tmp_path: Path) -> None:
    """A forked intervention at tick 260 must stay identical through 259 and diverge at 260+."""
    engine = SimulationEngine()
    cfg = WorldConfig(seed=99, mode="progression")
    base = engine.create_initial_world(cfg, bootstrap_starter_reef=True)

    snap_path = tmp_path / "fork_point.dw_snap"
    for _ in range(250):
        engine.step(base)
    save_snapshot(base, snap_path)

    fork = load_snapshot(snap_path)
    assert fork.compute_state_hash() == base.compute_state_hash()

    # Ticks 251..259 remain bit-identical
    for _ in range(251, 260):
        engine.step(base)
        engine.step(fork)
    assert fork.compute_state_hash() == base.compute_state_hash()

    # Diverge fork at tick 260 by seeding a new sponge
    engine.step(base)
    engine.step(fork, [Intervention(action_type="seed_organism", species_id="detritivore_sponge", x=-1.0, z=2.0)])
    assert fork.compute_state_hash() != base.compute_state_hash()
