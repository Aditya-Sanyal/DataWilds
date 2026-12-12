"""Layer isolation, PDE stability, toxicity mass conservation, and anti-soft-lock tests."""

from __future__ import annotations

import ast
from pathlib import Path

import numpy as np

from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.fields import SpatialFields
from datawilds.simulation.microbatch import TOXICITY_MASS_SCALE, compute_psi
from datawilds.simulation.models import BASELINE_HIST_8, Intervention, WorldConfig
from datawilds.simulation.terrain import generate_terrain

FORBIDDEN_SIM_IMPORTS = {"fastapi", "uvicorn", "sqlite3", "duckdb", "pyarrow", "polars", "uuid"}


def test_simulation_layer_isolation() -> None:
    """Pure simulation/ package must never import web, database, or nondeterministic UUID libs."""
    sim_dir = Path(__file__).resolve().parents[1] / "datawilds" / "simulation"
    py_files = list(sim_dir.glob("*.py"))
    assert len(py_files) >= 8

    for py_file in py_files:
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    root = alias.name.split(".")[0]
                    assert root not in FORBIDDEN_SIM_IMPORTS, f"Forbidden import {root!r} in {py_file.name}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                root = node.module.split(".")[0]
                assert root not in FORBIDDEN_SIM_IMPORTS, f"Forbidden import {root!r} in {py_file.name}"


def test_1000_tick_pde_bounds_and_stability() -> None:
    """64x64 spatial grids must stay finite and bounded in [0, 1] under 1000 heavy-load ticks."""
    terrain = generate_terrain(seed=1234)
    fields = SpatialFields.from_terrain(terrain)

    for tick in range(1000):
        # Heavy periodic Toxicity spikes + energy draws
        if tick % 3 == 0:
            fields.deposit_toxicity(26, 26, 0.12)
        fields.consume_energy(15, 28, 8.0)
        fields.consume_toxicity_recycle_biomass(34, 42, 4, 0.10)
        fields.step_fields(terrain)

    for arr in (fields.bio_energy, fields.biomass, fields.toxicity):
        assert np.all(np.isfinite(arr))
        assert float(np.min(arr)) >= 0.0
        assert float(np.max(arr)) <= 1.0


def test_mass_conserved_filter_waste_and_downhill_runoff() -> None:
    """Uphill Filter Coral waste must conserve Toxicity mass, flow downhill, and feed Detritivore Sponge."""
    engine = SimulationEngine()
    cfg = WorldConfig(seed=314, mode="progression", infinite_biomass=True)
    state = engine.create_initial_world(cfg, bootstrap_starter_reef=False)

    # Seed Vent on ridge + Filter Coral mid-slope + Tidal Basin in valley (no Detritivore yet)
    engine.step(
        state,
        [
            Intervention(action_type="seed_organism", species_id="crystal_vent", x=-9.5, z=-1.0),
            Intervention(action_type="seed_organism", species_id="filter_coral", x=-2.5, z=1.5),
            Intervention(action_type="seed_organism", species_id="tidal_basin", x=1.5, z=5.5),
        ],
    )

    total_scrubbed = 0.0
    total_expired = 0.0
    total_deposited = 0.0

    for _ in range(45):
        ev = engine.step(state)
        total_scrubbed += ev.scrubbed_waste_mass
        total_expired += ev.expired_waste_mass
        total_deposited += ev.deposited_toxicity

    expected_deposit = (total_scrubbed + total_expired) * TOXICITY_MASS_SCALE
    assert total_scrubbed > 5.0
    assert abs(total_deposited - expected_deposit) < 1e-3

    # Verify downhill Toxicity reached the abyssal basin around (1.5, 5.5)
    bgx, bgz = state.terrain.world_to_grid(1.5, 5.5)
    basin_tox_before = state.fields.sample_local_toxicity(bgx, bgz)
    assert basin_tox_before > 0.005

    # Now introduce a Detritivore Sponge at the basin edge and confirm Biomass recycling
    state.total_biomass = 50.0
    cfg_finite = WorldConfig(seed=314, mode="progression", infinite_biomass=False)
    state.config = cfg_finite

    engine.step(state, [Intervention(action_type="seed_organism", species_id="detritivore_sponge", x=2.2, z=5.8)])
    reclaimed_sum = 0.0
    recycled_sum = 0.0
    for _ in range(30):
        ev = engine.step(state)
        reclaimed_sum += ev.reclaimed_toxicity
        recycled_sum += ev.recycled_biomass

    assert reclaimed_sum > 0.01
    assert recycled_sum > 0.05


def test_histogram_normalization_and_bimodal_psi() -> None:
    """Every batch must keep |sum(hist_8) - 1| < 1e-5, and silent drift must trigger PSI > 0.25."""
    engine = SimulationEngine()
    state = engine.create_initial_world(WorldConfig(seed=55), bootstrap_starter_reef=True)

    # Normal baseline ticks
    for _ in range(15):
        ev = engine.step(state)
        for row in ev.organism_rows:
            assert abs(sum(row["hist_8"]) - 1.0) < 1e-5
            assert all(v >= 0.0 for v in row["hist_8"])

    # Trigger silent bimodal drift shock and verify mean stays ~0.50 while PSI > 0.25
    ev_drift = engine.step(state, [Intervention(action_type="inject_shock", params={"shock": "silent_drift"})])
    vent_row = next(r for r in ev_drift.organism_rows if r["species_id"] == "crystal_vent")
    psi = compute_psi(vent_row["hist_8"], BASELINE_HIST_8)
    assert abs(vent_row["mean"] - 0.50) < 0.05
    assert psi > 0.25
    assert vent_row["psi_score"] > 0.25


def test_free_triage_anti_softlock() -> None:
    """Snip, Uproot, and Pheromone Nudge must always succeed even with 0.0 Biomass."""
    engine = SimulationEngine()
    state = engine.create_initial_world(WorldConfig(seed=11, infinite_biomass=False), bootstrap_starter_reef=True)
    for _ in range(5):
        engine.step(state)

    assert len(state.tendrils) >= 1
    edge_id = sorted(state.tendrils)[0]
    org_id = sorted(state.organisms)[-1]

    state.total_biomass = 0.0
    ev = engine.step(
        state,
        [
            Intervention(action_type="snip_tendril", target_id=edge_id),
            Intervention(action_type="place_nudge", x=0.0, z=0.0),
            Intervention(action_type="uproot", target_id=org_id),
        ],
    )
    assert len(ev.intervention_rows) == 3
    assert edge_id not in state.tendrils
    assert org_id not in state.organisms
    assert state.total_biomass > 0.0  # Uproot also reclaims partial Biomass
