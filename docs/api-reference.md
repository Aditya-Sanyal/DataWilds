# DataWilds — API & WebSocket Reference

**Related Docs:** [Technical Architecture](./architecture.md) | [Data Model & Storage](./data-model.md)

---

## 1. Design Principles

* **REST (`FastAPI` + Pydantic v2)** handles run lifecycle, playback commands, deterministic player interventions, snapshot/forking, and on-demand analytical queries.
* **WebSocket (`WS /ws/runs/{run_id}`)** pushes real-time simulation keyframes, compact JSON tick deltas (`~4 KB`), alerts/milestone notifications, and compact binary spatial grid textures (`16,392 bytes`).
* All interventions submitted via REST are stamped onto the **next logical tick boundary** inside `RunManager` and recorded in `interventions` for exact replay determinism.

---

## 2. REST API Endpoints

### 2.1 Run Lifecycle & Playback Control
| Method & Path | Purpose | Request / Query | Key Response |
| :--- | :--- | :--- | :--- |
| `POST /api/runs` | Create & initialize new seeded biosphere | `{ name, mode: "progression"\|"sandbox", seed?, shock_intensity? }` | `RunSummary` (`run_id`, `seed`, `status="paused"`, `tick=0`) |
| `GET /api/runs` | List saved runs & parent→fork lineage | — | `list[RunSummary]` |
| `GET /api/runs/{run_id}/keyframe` | Fetch full world geometry, organisms, tendrils & terrain heightmap | — | `WorldKeyframe` (used on load, resync, or fork jump) |
| `POST /api/runs/{run_id}/control` | Control simulation playback | `{ command: "play"\|"pause"\|"step"\|"set_speed", speed?: 1\|2\|5 }` | `{ run_id, status, speed, current_tick }` |

### 2.2 Player Interventions (Queued to Next Tick Boundary)
* **`POST /api/runs/{run_id}/interventions`**
  * Request schema:
    ```json
    {
      "action_type": "seed_organism | uproot | snip_tendril | place_nudge | inject_shock",
      "species_id": "filter_coral",
      "target_id": "edge_uuid_or_org_uuid",
      "x": 12.4,
      "z": -8.1,
      "params": {}
    }
    ```
  * Validation: Checks `Biomass` cost & unlocked stage (or bypasses in `sandbox`); emergency triage (`uproot`, `snip_tendril`, `place_nudge`) always validates with **zero currency cost**.
  * Response (`202 Accepted`): `{ "queued_for_tick": 143, "seq": 1, "action_type": "snip_tendril" }`

### 2.3 Snapshots & Counterfactual Forking
| Method & Path | Purpose | Request Body | Key Response |
| :--- | :--- | :--- | :--- |
| `POST /api/runs/{run_id}/snapshots` | Save manual deterministic checkpoint | `{ label? }` | `SnapshotInfo` (`snapshot_id`, `tick`, `state_hash`) |
| `GET /api/runs/{run_id}/snapshots` | List snapshots for a run | — | `list[SnapshotInfo]` |
| `POST /api/runs/{run_id}/fork` | Branch new child run from snapshot or current tick | `{ snapshot_id?, name }` | Child `RunSummary` (`parent_run_id`, `fork_tick`) + initial `WorldKeyframe` |

### 2.4 Analytical Endpoints (DuckDB + Polars + SciPy + NetworkX)
| Method & Path | Tier | Query Params | Response Payload |
| :--- | :--- | :--- | :--- |
| `GET /api/runs/{run_id}/analytics/summary` | T1 | `window=200` | Time-series (`tick`, `apex_vitality`, `mean_toxicity`, `total_biomass`) |
| `GET /api/runs/{run_id}/analytics/organism/{org_id}` | T1–T2 | `window=150` | Per-tick metrics, live `hist_8`, `EWMA` mean & `±2.5σ` bounds, `PSI` history |
| `GET /api/runs/{run_id}/analytics/lineage/{org_id}` | T1 | `tick?` | Upstream DAG subgraph (`nodes`, `edges`, cumulative `age_latency`, drop/waste attribution) |
| `GET /api/runs/{run_id}/analytics/drift` | T2 | `threshold=0.15` | Ranked drifting sources/consumers with `PSI` divergence & bin deltas |
| `GET /api/runs/{run_id}/analytics/centrality` | T3 | `tick?` | `NetworkX` betweenness centrality, articulation points (`is_keystone`), fragility scores |
| `GET /api/analytics/compare` | T3 | `base_run_id`, `fork_run_id` | Paired post-`fork_tick` aligned series + summary deltas (`Δvitality`, `Δtoxicity`, `ΔPSI`) |

---

## 3. WebSocket Real-Time Stream (`WS /ws/runs/{run_id}`)

Upon connection, the server immediately sends a **`keyframe`** JSON message followed by continuous **`tick_delta`** JSON messages and periodic **binary spatial field frames**.

### 3.1 Text JSON Messages
1. **`keyframe` (Initial / Reconnect / Fork):**
   ```json
   {
     "type": "keyframe",
     "tick_id": 142,
     "maturity_stage": 1,
     "total_biomass": 124.5,
     "terrain_grid": [/* 64x64 quantized heightmap H[0..1] once per run */],
     "organisms": [/* full OrganismState list */],
     "tendrils": [/* full TendrilState list */],
     "fauna_anchors": [/* Signal Spores / Scavenger Motes / Drift Mites population anchors */]
   }
   ```
2. **`tick_delta` (Every Logical Tick — Target `~2–5 KB`):**
   ```json
   {
     "type": "tick_delta",
     "tick_id": 143,
     "prev_tick_id": 142,
     "summary": { "apex_vitality": 0.89, "total_biomass": 126.1, "mean_toxicity": 0.09, "maturity_stage": 1 },
     "organisms_upsert": [/* only spawned or changed metrics: id, health, eff, fill, psi, drift */],
     "organisms_removed": [],
     "tendrils_upsert": [/* id, flow, backpressure, thickness, age_latency, color_state */],
     "tendrils_removed": [],
     "fauna_anchors": [/* compact updated anchors */]
   }
   ```
   *Sequence Safety:* If the client observes `msg.prev_tick_id !== localTickId`, it transparently requests `GET /api/runs/{run_id}/keyframe` to self-heal without desyncing.
3. **`alert` / `milestone`:** Push notifications for **Tier 2 Precursor Warnings** (`PSI > 0.15`, `Backpressure > 0.80`, `Swamp > 0.55`) and **Stage Unlocks**.

### 3.2 Binary Spatial Field Frames (`16,392 bytes` every 2nd tick)
Rather than sending `12,288+` JSON floats for `64×64` spatial grids, the WebSocket emits a flat little-endian `ArrayBuffer` binary frame:

| Offset | Size | Field | Encoding |
| :--- | :--- | :--- | :--- |
| `0` | `2 bytes` | `magic` | `0x4457` (`"DW"`) |
| `2` | `1 byte` | `version` | `1` |
| `3` | `1 byte` | `flags` | Bitmask (`0x01` = active shock overlay) |
| `4` | `4 bytes` | `tick_id` | `uint32` little-endian |
| `8` | `16,384 bytes` | `rgba_fields` | `64 × 64 × 4` `Uint8` channels (`[0..255]` normalized `[0.0..1.0]`): `R = Bio-Energy`, `G = Biomass`, `B = Toxicity`, `A = Geothermal Seam Mask` |

The frontend copies `bytes.subarray(8)` directly into its persistent `THREE.DataTexture` buffer and marks `texture.needsUpdate = true` with **zero garbage allocation**.

---

## 4. Disturbance Summary Fields & Drift Analytics Contracts

- **WebSocket `summary` extensions (`keyframe` & `tick_delta`):**
  - `disturbance_phase`: `"calm" | "precursor" | "active"`
  - `disturbance_event`: `"" | "silent_drift" | "noise_storm" | "geothermal_brownout" | "burst_sync" | "drift_mite_bloom"`
  - `disturbance_intensity`: `float` (`0.0..1.0`)
  - `disturbance_eta`: `int` (ticks remaining in precursor or until next scheduled crisis)
  - `brownout_zone`: `[zone_x, zone_z, zone_radius] | null`
- **`GET /api/runs/{run_id}/analytics/organism/{organism_id}`:** Returns `series[]` enriched with `ewma_health`, `health_ucl`, `health_lcl`, `ewma_psi`, `psi_ucl`, `ewma_toxicity`, `toxicity_ucl`, `ewma_buffer`, `buffer_ucl`, plus top-level `ewma_lambda` (`0.22`), `drift_status` (`"calm" | "watch" | "alert"`), and `ewma_alerts[]`.
- **`GET /api/runs/{run_id}/analytics/lineage/{organism_id}?tick=`:** Returns upstream DAG `nodes[]`, `edges[]`, `upstream_org_ids[]`, `upstream_edge_ids[]`, `cumulative_latency`, `root_cause` attribution object, and `query_ms`.
- **`GET /api/runs/{run_id}/analytics/drift?threshold=0.10`:** Returns `counts: {calm, watch, alert}`, `query_ms`, and ranked `items[]` with `psi_score`, `status`, `hist_8`, `baseline_hist_8`, `bin_deltas`, `watch_tick`, and `alert_tick`.

---

## 5. NetworkX Centrality & Counterfactual A/B Contracts

- **`GET /api/runs/{run_id}/analytics/centrality?tick=`:** Returns `tick`, `query_ms`, `keystone_id`, `keystone_node`, `articulation_points[]`, `keystone_org_ids[]`, `keystone_edge_ids[]`, and ranked `nodes[]` with `betweenness`, `in_degree`, `out_degree`, `is_articulation_point`, `downstream_consumers`, and `fragility_score`.
- **`GET /api/analytics/compare?base_run_id=...&fork_run_id=...`:** Returns `base_run_id`, `fork_run_id`, `base_name`, `fork_name`, `fork_tick`, `query_ms`, `summary` (`aligned_count`, `latest_tick`, `final_delta_vitality`, `final_delta_toxicity`, `final_delta_psi`, `mean_delta_vitality`, `mean_delta_toxicity`, `mean_delta_psi`, `winner`), and paired `aligned_series[]`.
