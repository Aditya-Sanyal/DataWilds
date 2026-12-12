# DataWilds — Data Model & Storage

**Related Docs:** [Technical Architecture](./architecture.md) | [API & WebSocket Reference](./api-reference.md)

---

## 1. Five-Layer Data Architecture

DATA WILDS separates state, historical telemetry, analytical datasets, derived statistics, and experiment metadata cleanly across purpose-built local engines:

| Layer | Purpose | Technology / Format | Lifecycle |
| :--- | :--- | :--- | :--- |
| **1. Live Simulation State** | Active organisms, queues, tendrils, grids, RNG | In-memory Python `WorldState` + NumPy `float32` grids | Mutated per discrete tick `t` |
| **2. Raw Historical Events** | Immutable per-tick & action log | `HotArrowBuffer` (0–24 ticks) → partitioned `Parquet` (`zstd`) | Appended every tick; flushed every 25 ticks & on pause/stop/fork |
| **3. Analytical Datasets** | Zero-lag unified historical views | Ephemeral per-query `DuckDB` joining `HotArrowBuffer ∪ Parquet` | Created on demand, zero writer locks |
| **4. Derived Analytics** | `PSI`, `EWMA`, centrality, counterfactual diffs | `Polars` + `SciPy` + `NetworkX` | Computed lazily or cached per `(run_id, tick)` |
| **5. Run Metadata & Snapshots** | Run catalog, configs, fork lineage, checkpoints | `SQLite` (`WAL`) + compressed `.dw_snap` archives | Transactional updates on lifecycle & fork events |

---

## 2. Filesystem Layout (`data/`)

```text
data/
├── metadata.db                                  # SQLite OLTP database (runs, configs, snapshots)
└── runs/
    └── <run_id>/
        ├── terrain.npz                          # Seeded static heightmap H[64,64], ∇H, E_max[64,64]
        ├── events/
        │   ├── organism_ticks/part_0000.parquet
        │   ├── tendril_flows/part_0000.parquet
        │   ├── interventions/part_0000.parquet
        │   └── reef_summary/part_0000.parquet
        └── snapshots/
            └── tick_000250.dw_snap              # ZIP archive: state.json + rng.json + fields.npz
```

---

## 3. OLTP Metadata Schema (`SQLite`)

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS runs (
    run_id          TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    mode            TEXT NOT NULL CHECK (mode IN ('progression', 'sandbox')),
    seed            INTEGER NOT NULL,
    parent_run_id   TEXT REFERENCES runs(run_id),
    fork_tick       INTEGER,                     -- NULL for root runs; exact branch tick for forks
    current_tick    INTEGER NOT NULL DEFAULT 0,
    maturity_stage  INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_configs (
    run_id          TEXT PRIMARY KEY REFERENCES runs(run_id) ON DELETE CASCADE,
    grid_size       INTEGER NOT NULL DEFAULT 64,
    shock_intensity REAL NOT NULL DEFAULT 1.0,
    infinite_biomass INTEGER NOT NULL DEFAULT 0,
    config_json     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
    snapshot_id     TEXT PRIMARY KEY,
    run_id          TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
    tick            INTEGER NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('auto', 'manual', 'pre_fork')),
    state_hash      TEXT NOT NULL,               -- SHA-256 of canonical WorldState + RNG state
    file_path       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    UNIQUE(run_id, tick, kind)
);

CREATE INDEX IF NOT EXISTS idx_runs_parent ON runs(parent_run_id);
CREATE INDEX IF NOT EXISTS idx_snapshots_run_tick ON snapshots(run_id, tick);
```

---

## 4. OLAP Event Lake Schemas (`PyArrow` / `Parquet`)

All 4 event tables live under `data/runs/<run_id>/events/<table>/part_<seq>.parquet` using `zstd` compression. When `tick` flushes every `25` ticks, a single contiguous Arrow `Table` per event table is written atomically (`part_XXXX.parquet.tmp` → rename).

### 4.1 `organism_ticks`
| Column | Arrow Type | Notes |
| :--- | :--- | :--- |
| `tick` | `int32` | Logical tick index |
| `organism_id` | `string` | Unique organism UUID/short ID |
| `species_id` | `string` | e.g., `"crystal_vent"`, `"filter_coral"` |
| `role` | `string` | `"producer" \| "transformer" \| "storage" \| "decomposer" \| "consumer"` |
| `x`, `z` | `float32` | World XZ coordinates |
| `health` | `float32` | Normalized vitality `[0.0, 1.0]` |
| `bio_energy_draw` | `float32` | Actual Bio-Energy consumed on tick |
| `efficiency` | `float32` | Brownout throttle ratio `[0.15, 1.0]` |
| `buffer_fill` | `float32` | Normalized buffer utilization `[0.0, 1.0]` |
| `local_toxicity` | `float32` | Sampled `X[z_idx, x_idx]` `[0.0, 1.0]` |
| `psi_score` | `float32` | Rolling Population Stability Index vs baseline |
| `mean`, `std` | `float32` | First two moments of primary active stream |
| `hist_8` | `list<float32>(8)` | Fixed-size 8-bin probability sketch (`Σ = 1.0`) |

### 4.2 `tendril_flows`
| Column | Arrow Type | Notes |
| :--- | :--- | :--- |
| `tick` | `int32` | Logical tick index |
| `edge_id` | `string` | Canonical `<src_id>-><dst_id>` identifier |
| `src_id`, `dst_id` | `string` | Endpoint organism IDs |
| `schema_signature` | `string` | Active stream schema (e.g., `"S_CYAN.v1"`) |
| `lineage_path` | `string` | Compact `/` delimited ID trail for fast DuckDB lineage filtering |
| `record_volume` | `float32` | Volume transmitted on tick |
| `age_latency` | `float32` | Mean `(tick - created_tick)` freshness lag |
| `backpressure` | `float32` | Congestion metric `[0.0, 1.0]` |
| `thickness` | `float32` | Visual/capacity reinforcement weight |
| `null_rate` | `float32` | `[0.0, 1.0]` |
| `duplicate_rate` | `float32` | `[0.0, 1.0]` |
| `corruption_rate` | `float32` | `[0.0, 1.0]` |
| `is_overflow` | `bool` | Whether sprouted dynamically under backpressure |

### 4.3 `interventions`
| Column | Arrow Type | Notes |
| :--- | :--- | :--- |
| `tick` | `int32` | Tick where intervention took effect |
| `seq` | `int32` | Deterministic sequence order within tick |
| `action_type` | `string` | `"seed_organism" \| "uproot" \| "snip_tendril" \| "place_nudge" \| "inject_shock"` |
| `target_id` | `string` | Organism/edge ID if applicable (nullable) |
| `x`, `z` | `float32` | Spatial target (nullable) |
| `params_json` | `string` | Canonical JSON payload for exact replay |

### 4.4 `reef_summary`
| Column | Arrow Type | Notes |
| :--- | :--- | :--- |
| `tick` | `int32` | Logical tick index |
| `maturity_stage` | `int8` | `0`, `1`, `2`, or `3` |
| `apex_vitality` | `float32` | Mean Apex Consumer health `[0.0, 1.0]` |
| `total_biomass` | `float32` | Available reef seeding Biomass reserve |
| `mean_toxicity` | `float32` | Mean across `X[64,64]` |
| `active_organisms` | `int32` | Live anchored structure count |
| `active_tendrils` | `int32` | Live tendril edge count |
| `active_shock` | `string` | Active cycle/shock identifier or `""` |
| `rng_checksum` | `string` | Short hex digest of `PCG64` state for determinism checks |

---

## 5. Hot/Cold DuckDB Unified Query Pattern

To achieve zero-lag analytics without small-file bloat:
1. `HotArrowBuffer` holds ticks `[last_flush + 1 .. current_tick]` in memory as Python row lists converted on-demand into Arrow `RecordBatch`/`Table`s (`flush_interval = 25` ticks).
2. When an analytical endpoint runs, `DuckDB` creates an ephemeral in-memory connection (`duckdb.connect(":memory:")`), registers each hot Arrow table (`con.register("hot_organism_ticks", hot_tbl)`), and defines a unified `VIEW`:

```sql
CREATE OR REPLACE TEMP VIEW v_organism_ticks AS
SELECT * FROM read_parquet('data/runs/{run_id}/events/organism_ticks/*.parquet')
UNION ALL
SELECT * FROM hot_organism_ticks;
```

*Note:* If no Parquet parts have flushed yet (`tick < 25`), the query helper binds `v_organism_ticks` cleanly to `hot_organism_ticks` alone. When a fork branches at `fork_tick`, the child run optionally inherits a read-only view union (`parent WHERE tick <= fork_tick UNION ALL child`) for seamless full-history timeline charts!

---

## 6. Deterministic Snapshot Format (`.dw_snap`)

Each `.dw_snap` file is a standard ZIP archive containing three deterministic files:
1. `manifest.json`: `run_id`, `tick`, `seed`, `maturity_stage`, `total_biomass`, `active_organisms`, `active_tendrils`, `active_nudges`, `scar_cooldowns`, `disturbance_state`, `state_hash`.
2. `rng.json`: exact NumPy `PCG64.bit_generator.state` dictionary (`state` + `inc`).
3. `fields.npz`: `np.savez_compressed` containing `float32` `(64, 64)` arrays (`H`, `E`, `B`, `X`, `E_max`).
