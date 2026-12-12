"""Multi-seed determinism, ecological balancing, and analytics latency checks."""

from __future__ import annotations

import numpy as np
from pathlib import Path
from fastapi.testclient import TestClient

from datawilds.main import create_app
from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.models import WorldConfig


def test_multi_seed_1000_tick_determinism_and_stability() -> None:
    """Verify bit-exact 500-tick replay across multiple seeds and bounded 1000-tick starter equilibrium."""
    engine = SimulationEngine()
    for seed in (42, 108, 777):
        w1 = engine.create_initial_world(WorldConfig(seed=seed, mode="progression"))
        w2 = engine.create_initial_world(WorldConfig(seed=seed, mode="progression"))
        for _ in range(500):
            engine.step(w1)
            engine.step(w2)

        assert w1.compute_state_hash() == w2.compute_state_hash()
        assert np.all(np.isfinite(w1.fields.bio_energy))
        assert np.all(np.isfinite(w1.fields.biomass))
        assert np.all(np.isfinite(w1.fields.toxicity))
        assert float(np.min(w1.fields.bio_energy)) >= 0.0
        assert float(np.max(w1.fields.bio_energy)) <= 1.0
        assert float(np.min(w1.fields.toxicity)) >= 0.0
        assert float(np.max(w1.fields.toxicity)) <= 1.0

    # Calm baseline equilibrium check on seed #42 (no shocks)
    w_calm = engine.create_initial_world(WorldConfig(seed=42, mode="progression", shock_intensity=0.0))
    for _ in range(500):
        ev_calm = engine.step(w_calm)
    assert len(w_calm.organisms) == 5
    assert ev_calm.reef_summary["apex_vitality"] >= 0.85

    # 1,000-tick multi-disturbance marathon stability check (survives 10+ scheduled shock cycles unassisted)
    w_long = engine.create_initial_world(WorldConfig(seed=42, mode="progression"))
    for _ in range(1000):
        events = engine.step(w_long)

    assert len(w_long.organisms) == 5
    assert events.reef_summary["apex_vitality"] >= 0.50
    assert 0.0 <= events.reef_summary["mean_toxicity"] <= 0.45


def test_ecological_balancing_crisis_and_counterfactual_recovery(tmp_path: Path) -> None:
    """Verify crisis shocks degrade unbuffered reefs and surgical fork interventions outperform baseline."""
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        base_run = client.post(
            "/api/runs",
            json={
                "name": "Phase5 Crisis Baseline",
                "mode": "sandbox",
                "seed": 42,
                "infinite_biomass": True,
                "bootstrap_starter_reef": True,
            },
        ).json()
        base_id = base_run["run_id"]

        for _ in range(12):
            client.post(f"/api/runs/{base_id}/control", json={"command": "step"})

        # Trigger Concept 2 crisis: remove scrubber sponge, seed high-volume geyser, activate noise_storm
        client.post(
            f"/api/runs/{base_id}/interventions",
            json={"action_type": "uproot", "target_id": "org_0004"},
        )
        client.post(
            f"/api/runs/{base_id}/interventions",
            json={"action_type": "seed_organism", "species_id": "batch_geyser", "x": -8.0, "z": 3.5},
        )
        client.post(
            f"/api/runs/{base_id}/interventions",
            json={"action_type": "inject_shock", "params": {"shock": "noise_storm"}},
        )
        for _ in range(15):
            step_res = client.post(f"/api/runs/{base_id}/control", json={"command": "step"}).json()

        assert step_res["current_tick"] == 27

        # Fork counterfactual Branch B at tick 27 and apply mitigating interventions
        fork_res = client.post(
            f"/api/runs/{base_id}/fork",
            json={"name": "Phase5 Recovery Branch"},
        )
        assert fork_res.status_code == 201
        fork_id = fork_res.json()["run"]["run_id"]

        client.post(
            f"/api/runs/{fork_id}/interventions",
            json={"action_type": "inject_shock", "params": {"shock": ""}},
        )
        client.post(
            f"/api/runs/{fork_id}/interventions",
            json={"action_type": "seed_organism", "species_id": "detritivore_sponge", "x": 4.2, "z": 6.2},
        )

        for _ in range(25):
            client.post(f"/api/runs/{base_id}/control", json={"command": "step"})
            client.post(f"/api/runs/{fork_id}/control", json={"command": "step"})

        cmp_res = client.get(
            f"/api/analytics/compare?base_run_id={base_id}&fork_run_id={fork_id}"
        )
        assert cmp_res.status_code == 200
        cmp_body = cmp_res.json()
        assert cmp_body["summary"]["aligned_count"] == 25
        assert cmp_body["summary"]["final_delta_vitality"] > 0.0
        assert cmp_body["summary"]["winner"] == "fork"


def test_tier1_to_tier3_analytics_latency_budget(tmp_path: Path) -> None:
    """Verify warm DuckDB + NetworkX analytics endpoints execute within the 200 ms SLA budget."""
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        run_id = client.post(
            "/api/runs",
            json={
                "name": "Phase5 Latency Probe",
                "mode": "sandbox",
                "seed": 42,
                "infinite_biomass": True,
                "bootstrap_starter_reef": True,
            },
        ).json()["run_id"]

        # Advance across multiple Parquet flush boundaries (flush interval = 25 ticks)
        for _ in range(40):
            client.post(f"/api/runs/{run_id}/control", json={"command": "step"})

        # Warm first call + measure steady-state analytical query latency
        client.get(f"/api/runs/{run_id}/analytics/drift")
        drift_res = client.get(f"/api/runs/{run_id}/analytics/drift")
        lineage_res = client.get(f"/api/runs/{run_id}/analytics/lineage/org_0005")
        cen_res = client.get(f"/api/runs/{run_id}/analytics/centrality")

        assert drift_res.status_code == 200
        assert lineage_res.status_code == 200
        assert cen_res.status_code == 200

        assert drift_res.json()["query_ms"] < 200.0
        assert lineage_res.json()["query_ms"] < 200.0
        assert cen_res.json()["query_ms"] < 200.0
        assert cen_res.json()["keystone_id"] is not None
