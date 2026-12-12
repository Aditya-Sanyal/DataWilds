"""REST API, DuckDB analytics, WebSocket delta, and binary grid tests."""

from __future__ import annotations

import struct
from pathlib import Path

from fastapi.testclient import TestClient

from datawilds.main import create_app


def test_health_and_species_registry(tmp_path: Path) -> None:
    with TestClient(create_app(data_dir=tmp_path)) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"

        r_species = client.get("/api/species")
        assert r_species.status_code == 200
        payload = r_species.json()
        assert len(payload["species"]) == 10
        assert set(payload["fauna"]) == {"signal_spores", "scavenger_motes", "drift_mites"}


def test_run_lifecycle_interventions_and_duckdb_analytics(tmp_path: Path) -> None:
    with TestClient(create_app(data_dir=tmp_path)) as client:
        r_create = client.post(
            "/api/runs",
            json={"name": "Starter Reef", "mode": "progression", "seed": 42},
        )
        assert r_create.status_code == 201
        run_id = r_create.json()["run_id"]

        r_kf = client.get(f"/api/runs/{run_id}/keyframe")
        assert r_kf.status_code == 200
        kf = r_kf.json()
        assert kf["tick_id"] == 0
        assert len(kf["organisms"]) == 5
        assert len(kf["terrain_height"]) == 64 * 64

        # Queue free nudge + paid starter seed
        r_nudge = client.post(
            f"/api/runs/{run_id}/interventions",
            json={"action_type": "place_nudge", "x": 1.5, "z": 5.5},
        )
        assert r_nudge.status_code == 202
        assert r_nudge.json()["queued_for_tick"] == 1

        r_seed = client.post(
            f"/api/runs/{run_id}/interventions",
            json={"action_type": "seed_organism", "species_id": "canopy_bloom", "x": 9.2, "z": 1.0},
        )
        assert r_seed.status_code == 202

        # Step 4 ticks via control endpoint
        for expected_tick in range(1, 5):
            r_step = client.post(f"/api/runs/{run_id}/control", json={"command": "step"})
            assert r_step.status_code == 200
            assert r_step.json()["current_tick"] == expected_tick

        # Query DuckDB analytics endpoints across hot buffer
        r_sum = client.get(f"/api/runs/{run_id}/analytics/summary?window=50")
        assert r_sum.status_code == 200
        assert [row["tick"] for row in r_sum.json()["series"]] == [1, 2, 3, 4]

        r_org = client.get(f"/api/runs/{run_id}/analytics/organism/org_0001")
        assert r_org.status_code == 200
        org_data = r_org.json()
        assert org_data["count"] == 4
        assert len(org_data["latest"]["hist_8"]) == 8


def test_websocket_keyframe_delta_and_binary_0x4457(tmp_path: Path) -> None:
    with TestClient(create_app(data_dir=tmp_path)) as client:
        run_id = client.post("/api/runs", json={"name": "WS Reef", "seed": 101}).json()["run_id"]

        with client.websocket_connect(f"/ws/runs/{run_id}") as ws:
            init_kf = ws.receive_json()
            assert init_kf["type"] == "keyframe"
            assert init_kf["tick_id"] == 0
            assert len(init_kf["terrain_height"]) == 4096

            init_bin = ws.receive_bytes()
            assert len(init_bin) == 8 + 64 * 64 * 4
            magic, version, _flags, tick_id = struct.unpack("<HBBI", init_bin[:8])
            assert magic == 0x4457
            assert version == 1
            assert tick_id == 0

            # Step via REST -> WS receives sequential tick_delta + binary frame
            for expected_tick in (1, 2):
                r_step = client.post(f"/api/runs/{run_id}/control", json={"command": "step"})
                assert r_step.status_code == 200

                delta = ws.receive_json()
                assert delta["type"] == "tick_delta"
                assert delta["prev_tick_id"] == expected_tick - 1
                assert delta["tick_id"] == expected_tick

                grid_frame = ws.receive_bytes()
                assert len(grid_frame) == 16392
                b_magic, b_ver, _, b_tick = struct.unpack("<HBBI", grid_frame[:8])
                assert b_magic == 0x4457
                assert b_ver == 1
                assert b_tick == expected_tick


def test_snapshot_and_fork_endpoint_parity(tmp_path: Path) -> None:
    with TestClient(create_app(data_dir=tmp_path)) as client:
        run_id = client.post("/api/runs", json={"name": "Parent", "seed": 88}).json()["run_id"]
        for _ in range(10):
            client.post(f"/api/runs/{run_id}/control", json={"command": "step"})

        r_snap = client.post(f"/api/runs/{run_id}/snapshots", json={"kind": "manual"})
        assert r_snap.status_code == 201
        snap_id = r_snap.json()["snapshot_id"]
        assert r_snap.json()["tick"] == 10

        r_fork = client.post(
            f"/api/runs/{run_id}/fork",
            json={"snapshot_id": snap_id, "name": "Branch B"},
        )
        assert r_fork.status_code == 201
        fork_payload = r_fork.json()
        fork_id = fork_payload["run"]["run_id"]
        assert fork_payload["run"]["parent_run_id"] == run_id
        assert fork_payload["run"]["fork_tick"] == 10
        assert fork_payload["keyframe"]["tick_id"] == 10

        # Advance both 5 identical ticks and confirm identical summary vitality
        for _ in range(5):
            client.post(f"/api/runs/{run_id}/control", json={"command": "step"})
            client.post(f"/api/runs/{fork_id}/control", json={"command": "step"})

        sum_parent = client.get(f"/api/runs/{run_id}/analytics/summary").json()["series"][-1]
        sum_fork = client.get(f"/api/runs/{fork_id}/analytics/summary").json()["series"][-1]
        assert sum_parent["tick"] == 15
        assert sum_fork["tick"] == 15
        assert sum_parent["rng_checksum"] == sum_fork["rng_checksum"]
        assert abs(sum_parent["apex_vitality"] - sum_fork["apex_vitality"]) < 1e-6
