"""NetworkX keystone centrality and counterfactual A/B fork comparison tests."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from datawilds.analytics.graph_metrics import compute_reef_centrality
from datawilds.main import create_app
from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.models import Intervention, WorldConfig
from datawilds.storage.lakehouse import RunEventLake


def test_networkx_centrality_identifies_bridge_keystone(tmp_path: Path) -> None:
    engine = SimulationEngine()
    cfg = WorldConfig(seed=42, mode="sandbox", infinite_biomass=True)
    state = engine.create_initial_world(cfg, bootstrap_starter_reef=False)
    lake = RunEventLake(tmp_path / "run_c", flush_interval=25)

    # Linear multi-hop topology beyond skip-link sense_radius so interior bridge nodes are true cut vertices
    engine.step(
        state,
        [
            Intervention(action_type="seed_organism", species_id="crystal_vent", x=-13.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="filter_coral", x=-2.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="tidal_basin", x=8.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="canopy_bloom", x=16.0, z=0.0),
        ],
    )
    for _ in range(15):
        engine.step(state)

    coral = next(o for o in state.organisms.values() if o.species_id == "filter_coral")
    basin = next(o for o in state.organisms.values() if o.species_id == "tidal_basin")

    res = compute_reef_centrality(state, lake)
    assert res["keystone_id"] in {coral.organism_id, basin.organism_id}
    assert coral.organism_id in res["articulation_points"]
    coral_entry = next(n for n in res["nodes"] if n["organism_id"] == coral.organism_id)
    assert coral_entry["is_articulation_point"] is True
    assert coral_entry["downstream_consumers"] >= 1
    assert coral_entry["fragility_score"] > 0.30
    assert len(res["keystone_edge_ids"]) >= 1


def test_centrality_and_counterfactual_fork_ab_compare(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        base_run = client.post(
            "/api/runs",
            json={
                "name": "Branch A Baseline",
                "mode": "sandbox",
                "seed": 42,
                "infinite_biomass": True,
                "bootstrap_starter_reef": True,
            },
        ).json()
        base_id = base_run["run_id"]

        # Let starter tendrils sprout, then inject silent_drift for 15 ticks
        for _ in range(15):
            client.post(f"/api/runs/{base_id}/control", json={"command": "step"})
        client.post(
            f"/api/runs/{base_id}/interventions",
            json={"action_type": "inject_shock", "params": {"shock": "silent_drift"}},
        )
        for _ in range(10):
            client.post(f"/api/runs/{base_id}/control", json={"command": "step"})

        # Check centrality API contract
        cen_res = client.get(f"/api/runs/{base_id}/analytics/centrality")
        assert cen_res.status_code == 200
        cen_body = cen_res.json()
        assert cen_body["query_ms"] < 150.0
        assert cen_body["keystone_id"] is not None
        assert len(cen_body["nodes"]) == 5

        # Fork at tick 25 -> Branch B intervenes (clears shock & seeds Adaptive Polyp) while Branch A suffers drift
        fork_res = client.post(
            f"/api/runs/{base_id}/fork",
            json={"name": "Branch B Intervened"},
        )
        assert fork_res.status_code == 201
        fork_id = fork_res.json()["run"]["run_id"]
        assert fork_res.json()["run"]["fork_tick"] == 25

        client.post(
            f"/api/runs/{fork_id}/interventions",
            json={"action_type": "inject_shock", "params": {"shock": ""}},
        )
        client.post(
            f"/api/runs/{fork_id}/interventions",
            json={"action_type": "seed_organism", "species_id": "adaptive_polyp", "x": -6.0, "z": 1.0},
        )

        # Advance both branches cleanly 25 ticks beyond fork_tick
        for _ in range(25):
            client.post(f"/api/runs/{base_id}/control", json={"command": "step"})
            client.post(f"/api/runs/{fork_id}/control", json={"command": "step"})

        cmp_res = client.get(
            f"/api/analytics/compare?base_run_id={base_id}&fork_run_id={fork_id}"
        )
        assert cmp_res.status_code == 200
        cmp_body = cmp_res.json()
        assert cmp_body["fork_tick"] == 25
        assert cmp_body["summary"]["aligned_count"] == 25
        assert cmp_body["summary"]["final_delta_vitality"] > 0.15
        assert cmp_body["summary"]["final_delta_psi"] < -0.50
        assert cmp_body["summary"]["winner"] == "fork"
