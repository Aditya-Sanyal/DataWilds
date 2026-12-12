"""Ecological mechanics tests: batch bursts, windowed joins, drift stabilization, mites, and stage progression."""

from __future__ import annotations

from pathlib import Path

from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.microbatch import (
    DRIFT_HIST_BIMODAL,
    WEAVER_JOIN_WINDOW,
    compute_psi,
    transform_adaptive_polyp,
    transform_symbiotic_weaver,
)
from datawilds.simulation.models import BASELINE_HIST_8, Intervention, Organism, SignalMicroBatch, WorldConfig
from datawilds.simulation.registry import get_species
from datawilds.simulation.snapshot import load_snapshot, save_snapshot


def test_batch_geyser_burst_and_archive_trench_ttl() -> None:
    engine = SimulationEngine()
    cfg = WorldConfig(seed=42, mode="sandbox", infinite_biomass=True)
    state = engine.create_initial_world(cfg, bootstrap_starter_reef=False)

    engine.step(
        state,
        [
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-4.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="archive_trench", x=0.5, z=0.0),
        ],
    )
    geyser = next(o for o in state.organisms.values() if o.species_id == "batch_geyser")
    trench = next(o for o in state.organisms.values() if o.species_id == "archive_trench")

    # Run through a full 12-tick burst cycle and verify periodic eruption & smoothing
    burst_ticks = 0
    total_expired = 0.0
    for _ in range(36):
        ev = engine.step(state)
        total_expired += ev.expired_waste_mass
        if geyser.burst_phase == 0 and trench.buffer_fill > 0.0:
            burst_ticks += 1

    assert burst_ticks >= 2
    # Archive Trench TTL is 90 ticks, so zero batches expire in 36 ticks
    assert total_expired == 0.0
    assert trench.schema_out.startswith("S_AMBER")


def test_symbiotic_weaver_windowed_join_and_unmatched_waste() -> None:
    weaver_spec = get_species("symbiotic_weaver")
    weaver = Organism(
        organism_id="org_w1",
        species_id="symbiotic_weaver",
        role="transformer",
        x=0.0,
        z=0.0,
        grid_x=32,
        grid_z=32,
        efficiency=0.95,
    )
    seq = 100

    def next_bid() -> int:
        nonlocal seq
        seq += 1
        return seq

    cyan = SignalMicroBatch(
        batch_id=1,
        schema_signature="S_CYAN.v1",
        lineage_path=("org_c",),
        record_volume=24.0,
        created_tick=1,
        null_rate=0.04,
        duplicate_rate=0.03,
        corruption_rate=0.02,
        mean=0.5,
        std=0.2,
        hist_8=BASELINE_HIST_8,
    )
    amber = SignalMicroBatch(
        batch_id=2,
        schema_signature="S_AMBER.v1",
        lineage_path=("org_a",),
        record_volume=40.0,
        created_tick=2,
        null_rate=0.06,
        duplicate_rate=0.04,
        corruption_rate=0.03,
        mean=0.5,
        std=0.2,
        hist_8=BASELINE_HIST_8,
    )

    joined, scrubbed, expired, fill = transform_symbiotic_weaver(weaver, [cyan], tick=1, spec=weaver_spec, alloc_batch_id=next_bid)
    assert joined == []
    assert expired == 0.0
    assert fill > 0.0

    # Pair with S_AMBER within join window -> S_JOIN_CYAN_AMBER.v1 emitted; surplus Amber stays buffered
    joined2, scrubbed2, expired2, _ = transform_symbiotic_weaver(weaver, [amber], tick=3, spec=weaver_spec, alloc_batch_id=next_bid)
    assert len(joined2) == 1
    assert joined2[0].schema_signature == "S_JOIN_CYAN_AMBER.v1"
    assert joined2[0].record_volume > 40.0
    assert expired2 == 0.0

    # Advance past WEAVER_JOIN_WINDOW without matching partner -> leftover Amber expires as waste
    _, _, expired_late, fill_late = transform_symbiotic_weaver(
        weaver, [], tick=3 + WEAVER_JOIN_WINDOW + 1, spec=weaver_spec, alloc_batch_id=next_bid
    )
    assert expired_late >= 15.0
    assert fill_late == 0.0


def test_adaptive_polyp_stabilizes_drift_and_recovers_v2() -> None:
    polyp_spec = get_species("adaptive_polyp")
    polyp = Organism(
        organism_id="org_p1",
        species_id="adaptive_polyp",
        role="transformer",
        x=0.0,
        z=0.0,
        grid_x=32,
        grid_z=32,
        efficiency=0.95,
    )
    drifted_batch = SignalMicroBatch(
        batch_id=50,
        schema_signature="S_JOIN_CYAN_AMBER.v2",
        lineage_path=("org_g", "org_w"),
        record_volume=30.0,
        created_tick=10,
        null_rate=0.10,
        duplicate_rate=0.08,
        corruption_rate=0.06,
        mean=0.5,
        std=0.41,
        hist_8=DRIFT_HIST_BIMODAL,
    )
    raw_psi = compute_psi(drifted_batch.hist_8, polyp.baseline_hist_8)
    stabilized, waste = transform_adaptive_polyp(polyp, drifted_batch, efficiency=0.95, spec=polyp_spec)
    stabilized_psi = compute_psi(stabilized.hist_8, polyp.baseline_hist_8)

    assert raw_psi > 0.60
    assert stabilized_psi < raw_psi * 0.25
    assert stabilized.schema_signature == "S_JOIN_CYAN_AMBER.v1"
    assert waste > 0.0


def test_harmonic_crown_requires_joined_stream_and_drift_mites_spawn() -> None:
    engine = SimulationEngine()
    # Compare Crown fed unenriched Cyan vs Enriched Join
    cfg_a = WorldConfig(seed=7, mode="sandbox", infinite_biomass=True)
    state_unenriched = engine.create_initial_world(cfg_a, bootstrap_starter_reef=False)
    engine.step(
        state_unenriched,
        [
            Intervention(action_type="seed_organism", species_id="crystal_vent", x=-4.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="harmonic_crown", x=0.0, z=0.0),
        ],
    )
    for _ in range(25):
        engine.step(state_unenriched)
    crown_unenriched = next(o for o in state_unenriched.organisms.values() if o.species_id == "harmonic_crown")

    # Joined healthy reef + shock Drift -> Drift Mites endogenous spawn + tendril corruption
    cfg_b = WorldConfig(seed=7, mode="sandbox", infinite_biomass=True)
    state_joined = engine.create_initial_world(cfg_b, bootstrap_starter_reef=False)
    engine.step(
        state_joined,
        [
            Intervention(action_type="seed_organism", species_id="crystal_vent", x=-6.0, z=-2.0),
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-6.0, z=2.0),
            Intervention(action_type="seed_organism", species_id="archive_trench", x=-2.5, z=2.0),
            Intervention(action_type="seed_organism", species_id="symbiotic_weaver", x=-1.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="harmonic_crown", x=3.0, z=0.0),
        ],
    )
    for _ in range(30):
        engine.step(state_joined)
    crown_joined = next(o for o in state_joined.organisms.values() if o.species_id == "harmonic_crown")
    assert crown_joined.health > crown_unenriched.health + 0.15

    # Now inject Silent Drift shock -> Drift Mites endogenously infest drifting nodes
    engine.step(state_joined, [Intervention(action_type="inject_shock", params={"shock": "silent_drift"})])
    mite_seen = False
    elevated_corr = False
    for _ in range(15):
        engine.step(state_joined)
        if any(f.fauna_type == "drift_mites" for f in state_joined.fauna_anchors):
            mite_seen = True
        if any(t.corruption_rate >= 0.065 for t in state_joined.tendrils.values()):
            elevated_corr = True
    assert mite_seen
    assert elevated_corr


def test_progression_stage_0_to_2_and_sandbox_and_snapshot(tmp_path: Path) -> None:
    engine = SimulationEngine()

    # Sandbox unlocks Stage 2 immediately on creation
    sandbox = engine.create_initial_world(WorldConfig(seed=11, mode="sandbox"))
    assert sandbox.maturity_stage == 2

    # Progression unlocks Stage 1 and then Stage 2 via healthy Weaver + Canopies
    prog = engine.create_initial_world(WorldConfig(seed=11, mode="progression", infinite_biomass=True))
    assert prog.maturity_stage == 0
    # Add second canopy and clean starter links so 2+ canopies thrive -> Stage 1
    engine.step(prog, [Intervention(action_type="seed_organism", species_id="canopy_bloom", x=6.0, z=4.5)])
    for _ in range(60):
        engine.step(prog)
        if prog.maturity_stage >= 1:
            break
    assert prog.maturity_stage == 1

    # Stage 1 unlocks Batch Geyser + Symbiotic Weaver + Archive Trench; deploy them for Stage 2
    engine.step(
        prog,
        [
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-7.0, z=4.5),
            Intervention(action_type="seed_organism", species_id="archive_trench", x=-4.0, z=4.5),
            Intervention(action_type="seed_organism", species_id="symbiotic_weaver", x=-1.5, z=3.2),
        ],
    )
    for _ in range(80):
        engine.step(prog)
        if prog.maturity_stage == 2:
            break
    assert prog.maturity_stage == 2

    snap_path = tmp_path / "m2_stage2.dw_snap"
    expected_hash = save_snapshot(prog, snap_path)
    restored = load_snapshot(snap_path)
    assert restored.maturity_stage == 2
    assert restored.compute_state_hash() == expected_hash


def test_stage2_progresses_smoothly_across_geyser_cooldown_and_requires_real_join(tmp_path: Path) -> None:
    engine = SimulationEngine()
    prog = engine.create_initial_world(WorldConfig(seed=42, mode="progression", infinite_biomass=True))

    # Stage 0 -> 1
    engine.step(prog, [Intervention(action_type="seed_organism", species_id="canopy_bloom", x=5.5, z=3.5)])
    for _ in range(60):
        engine.step(prog)
        if prog.maturity_stage >= 1:
            break
    assert prog.maturity_stage == 1

    # Unfed Symbiotic Weaver (no Batch Geyser) must NOT advance stage2_streak
    engine.step(prog, [Intervention(action_type="seed_organism", species_id="symbiotic_weaver", x=1.5, z=-1.5)])
    for _ in range(20):
        engine.step(prog)
    assert prog.maturity_stage == 1
    assert prog.stage2_streak == 0

    # Add Batch Geyser ONLY (no Archive Trench needed): streak must bridge the 12-tick geyser cooldown smoothly
    engine.step(prog, [Intervention(action_type="seed_organism", species_id="batch_geyser", x=-4.5, z=-3.5)])
    for _ in range(70):
        engine.step(prog)
        if prog.maturity_stage >= 2:
            break
    assert prog.maturity_stage == 2

    # Stage 2 -> Stage 3 Abyssal Sanctuary: add Archive Trench to smooth burst intervals + Crown + Polyp
    engine.step(
        prog,
        [
            Intervention(action_type="seed_organism", species_id="archive_trench", x=-2.5, z=-2.2),
            Intervention(action_type="seed_organism", species_id="adaptive_polyp", x=3.2, z=-1.5),
            Intervention(action_type="seed_organism", species_id="harmonic_crown", x=6.0, z=-2.0),
        ],
    )
    saw_stage3_milestone = False
    for _ in range(120):
        ev = engine.step(prog)
        if any(m["stage"] == 3 for m in ev.milestones):
            saw_stage3_milestone = True
            break
    assert prog.stage3_streak >= 20
    assert saw_stage3_milestone

    snap_path = tmp_path / "m2_stage3.dw_snap"
    expected_hash = save_snapshot(prog, snap_path)
    restored = load_snapshot(snap_path)
    assert restored.stage3_streak == prog.stage3_streak
    assert restored.compute_state_hash() == expected_hash
