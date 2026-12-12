"""Analytics, EWMA control charts, lineage attribution, and disturbance scheduling tests."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from datawilds.main import create_app
from datawilds.simulation.engine import SimulationEngine
from datawilds.simulation.models import Intervention, WorldConfig
from datawilds.simulation.snapshot import load_snapshot, save_snapshot


def test_all_5_disturbance_shocks_determinism_and_snapshot(tmp_path: Path) -> None:
    shocks = (
        "geothermal_brownout",
        "noise_storm",
        "silent_drift",
        "burst_sync",
        "drift_mite_bloom",
    )
    engine = SimulationEngine()

    for idx, shock_id in enumerate(shocks):
        cfg_a = WorldConfig(seed=100 + idx, mode="sandbox", infinite_biomass=True)
        cfg_b = WorldConfig(seed=100 + idx, mode="sandbox", infinite_biomass=True)
        sa = engine.create_initial_world(cfg_a)
        sb = engine.create_initial_world(cfg_b)

        setup = [
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-6.0, z=2.0),
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-5.5, z=-4.5),
            Intervention(action_type="inject_shock", params={"shock": shock_id, "phase": "precursor"}),
        ]
        engine.step(sa, setup)
        engine.step(sb, setup)

        for _ in range(45):
            engine.step(sa)
            engine.step(sb)

        assert sa.disturbance.event_id == shock_id
        assert sa.disturbance.phase == "active"
        assert sa.active_shock == shock_id
        assert sa.compute_state_hash() == sb.compute_state_hash()

        snap_path = tmp_path / f"shock_{shock_id}.dw_snap"
        expected_hash = save_snapshot(sa, snap_path)
        restored = load_snapshot(snap_path)
        assert restored.disturbance.event_id == shock_id
        assert restored.disturbance.phase == "active"
        assert restored.compute_state_hash() == expected_hash


def test_silent_drift_precursor_psi_lead_time() -> None:
    engine = SimulationEngine()
    cfg = WorldConfig(seed=7, mode="sandbox", infinite_biomass=True)
    state = engine.create_initial_world(cfg, bootstrap_starter_reef=False)

    engine.step(
        state,
        [
            Intervention(action_type="seed_organism", species_id="crystal_vent", x=-6.0, z=-2.0),
            Intervention(action_type="seed_organism", species_id="batch_geyser", x=-6.0, z=2.0),
            Intervention(action_type="seed_organism", species_id="archive_trench", x=-2.5, z=2.0),
            Intervention(action_type="seed_organism", species_id="symbiotic_weaver", x=-1.0, z=0.0),
            Intervention(action_type="seed_organism", species_id="harmonic_crown", x=3.0, z=0.0),
        ],
    )
    for _ in range(30):
        engine.step(state)

    crown = next(o for o in state.organisms.values() if o.species_id == "harmonic_crown")
    assert crown.health >= 0.72

    # Inject Silent Drift precursor (30 ticks before active schema mutation)
    engine.step(state, [Intervention(action_type="inject_shock", params={"shock": "silent_drift", "phase": "precursor"})])

    psi_crossed_tick: int | None = None
    crown_bleach_tick: int | None = None

    for _ in range(60):
        engine.step(state)
        if psi_crossed_tick is None and any(o.psi_score > 0.25 for o in state.organisms.values()):
            psi_crossed_tick = state.tick
            # Bimodal silent drift preserves stream mean near 0.50
            vent = next(o for o in state.organisms.values() if o.species_id == "crystal_vent")
            assert abs(vent.last_mean - 0.50) <= 0.06
        if crown_bleach_tick is None and crown.health < 0.50:
            crown_bleach_tick = state.tick

    assert psi_crossed_tick is not None
    assert crown_bleach_tick is not None
    assert (crown_bleach_tick - psi_crossed_tick) >= 15


def test_duckdb_lineage_ewma_and_drift_endpoints(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        run = client.post(
            "/api/runs",
            json={
                "name": "Analytics Check",
                "mode": "sandbox",
                "seed": 42,
                "infinite_biomass": True,
                "bootstrap_starter_reef": True,
            },
        ).json()
        run_id = run["run_id"]

        # Step 120 ticks calmly so Parquet + hot Arrow buffer span across multiple flushes
        for _ in range(120):
            r = client.post(f"/api/runs/{run_id}/control", json={"command": "step"})
            assert r.status_code == 200

        # Inject Silent Drift and step 20 ticks
        client.post(
            f"/api/runs/{run_id}/interventions",
            json={"action_type": "inject_shock", "params": {"shock": "silent_drift"}},
        )
        for _ in range(20):
            client.post(f"/api/runs/{run_id}/control", json={"command": "step"})

        # 1. Organism EWMA endpoint
        org_res = client.get(f"/api/runs/{run_id}/analytics/organism/org_0005?window=150")
        assert org_res.status_code == 200
        org_body = org_res.json()
        assert org_body["count"] == 140
        assert "ewma_alerts" in org_body
        latest_pt = org_body["series"][-1]
        for key in ("ewma_health", "health_ucl", "health_lcl", "ewma_psi", "psi_ucl", "ewma_toxicity"):
            assert key in latest_pt

        # 2. Lineage endpoint (< 150 ms)
        lin_res = client.get(f"/api/runs/{run_id}/analytics/lineage/org_0005")
        assert lin_res.status_code == 200
        lin_body = lin_res.json()
        assert lin_body["target_id"] == "org_0005"
        assert lin_body["query_ms"] < 150.0
        assert "org_0001" in lin_body["upstream_org_ids"]
        assert len(lin_body["upstream_edge_ids"]) >= 1
        assert lin_body["root_cause"] is not None
        assert lin_body["root_cause"]["psi_score"] > 0.25

        # 3. Drift Radar endpoint
        drift_res = client.get(f"/api/runs/{run_id}/analytics/drift?threshold=0.10")
        assert drift_res.status_code == 200
        drift_body = drift_res.json()
        assert drift_body["counts"]["alert"] >= 1
        top_item = drift_body["items"][0]
        assert top_item["status"] == "alert"
        assert top_item["watch_tick"] is not None
        assert top_item["alert_tick"] is not None
        assert len(top_item["bin_deltas"]) == 8
