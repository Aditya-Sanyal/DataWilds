# DataWilds — Technical Architecture

**Related Docs:** [Data Model & Storage](./data-model.md) | [API & WebSocket Reference](./api-reference.md) | [Simulation Mechanics](./simulation-mechanics.md)

---

## 1. High-Level 4-Layer Architecture

DataWilds separates **rendering**, **transport/API**, **deterministic simulation**, and **lakehouse persistence/analytics** so presentation and database concerns never leak into simulation rules.

```mermaid
flowchart LR
    UI["1. Browser 3D Client<br/>(React, R3F, Three.js, GLSL, Zustand, ECharts)"]
    API["2. FastAPI WS & REST Gateway<br/>(RunRunner, WebSocket Stream, Pydantic v2)"]
    SIM["3. Pure Python Sim Core<br/>(WorldState, PCG64, NumPy 64x64, SciPy, Chemotaxis)"]
    LAKE["4. Zero-Server Local Lakehouse<br/>(SQLite OLTP, HotArrowBuffer -> Parquet, DuckDB, Polars, NetworkX)"]

    UI -- "WS Keyframe + 4KB Deltas + 16KB Bin" --> API
    UI -- "REST Control / Interventions / Analytics" --> API
    API -- "Step & Queue Actions" --> SIM
    SIM -- "Tick Events & Snapshots" --> LAKE
    API -- "Stateless Read Queries" --> LAKE
```

---

## 2. Monorepo Directory Structure

```text
DataWilds/
├── docker-compose.yml
├── backend/
│   ├── Dockerfile
│   ├── pyproject.toml                  # Python >= 3.11 dependencies & pytest config
│   ├── datawilds/
│   │   ├── main.py                     # FastAPI entrypoint, CORS, lifespan & routes
│   │   ├── simulation/                 # Pure core (zero FastAPI / DB / web imports)
│   │   │   ├── models.py               # WorldConfig, WorldState, Organism, Tendril dataclasses
│   │   │   ├── rng.py                  # Deterministic PCG64 wrapper & state checksums
│   │   │   ├── registry.py             # Declarative species & fauna definitions
│   │   │   ├── terrain.py              # Seeded heightmap H, gradient ∇H, geothermal seams
│   │   │   ├── fields.py               # 64×64 float32 spatial PDE grids
│   │   │   ├── microbatch.py           # SignalMicroBatch, 8-bin hist, PSI & transforms
│   │   │   ├── chemotaxis.py           # cKDTree neighbor search, affinity scoring & pruning
│   │   │   ├── disturbance.py          # Disturbance scheduler & shock archetypes
│   │   │   ├── snapshot.py             # Compressed .dw_snap state & RNG serialization
│   │   │   └── engine.py               # WorldState initialization & 9-step tick loop
│   │   ├── storage/
│   │   │   ├── metadata_repo.py        # SQLite WAL metadata repository (runs, forks, snapshots)
│   │   │   ├── schemas.py              # PyArrow schemas for 4 Parquet event tables
│   │   │   ├── lakehouse.py            # Buffered Arrow/Parquet writer & unified DuckDB views
│   │   │   └── snapshot_store.py       # .dw_snap checkpoint file manager
│   │   ├── analytics/
│   │   │   ├── telemetry_service.py    # DuckDB time-series, EWMA control bounds, PSI & lineage
│   │   │   ├── graph_metrics.py        # NetworkX betweenness, articulation points & fragility
│   │   │   └── compare_service.py      # Counterfactual A/B paired run comparison
│   │   └── api/
│   │       ├── models.py               # Pydantic v2 REST & WebSocket schemas
│   │       ├── run_manager.py          # Async tick loop, speed scaling & WS fanout
│   │       ├── routes_runs.py          # Run lifecycle, control, interventions & forks
│   │       ├── routes_analytics.py     # Telemetry, drift, centrality & compare endpoints
│   │       └── ws.py                   # Binary spatial frame packer & delta serializer
│   └── tests/                          # Unit, determinism, ecology, analytics & API tests
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   ├── vite.config.ts
│   ├── public/textures/                # Basalt, coral, magma & moss PBR albedo maps
│   └── src/
│       ├── api/                        # Typed REST client & WS delta/binary decoder
│       ├── store/
│       │   ├── simFrameBuffer.ts       # Non-React frame buffer (terrain, fields, metrics)
│       │   └── uiStore.ts              # Zustand store for HUD state & campaign progression
│       ├── shaders/                    # Custom GLSL terrain, organism, sky, swamp & tendril shaders
│       ├── scene/                      # R3F 3D canvas, SMAA postprocessing, meshes, particles & boids
│       └── hud/                        # Start screen, tutorial, toolbar, inspector & Analytics Lab
└── docs/                               # Technical docs and screenshots
```

---

## 3. Runtime & Toolchain

* **Backend:** Python 3.11+ (`fastapi`, `uvicorn[standard]`, `pydantic>=2`, `numpy`, `scipy`, `polars`, `pyarrow`, `duckdb`, `networkx`).
* **Frontend:** Node.js 20+ with Vite, React, TypeScript (`three`, `@react-three/fiber`, `@react-three/drei`, `@react-three/postprocessing`, `postprocessing`, `zustand`).

---

## 4. Strict Layer Isolation & Architectural Rules

1. **Headless Purity (`simulation/`):** `simulation/` imports only Python stdlib, `numpy`, and `scipy` (`cKDTree` for spatial proximity). It never imports `fastapi`, `sqlite3`, `duckdb`, `pyarrow`, or `uvicorn`. Headless runs execute hundreds of ticks in milliseconds inside `pytest`.
2. **Read-Only Analytics (`analytics/`):** Analytical services open **per-request in-memory `DuckDB` connections**, attach the run's `Parquet` partition globs alongside read-only snapshots of `HotArrowBuffer` tables, run vectorized SQL/Polars/SciPy/NetworkX computations, and close cleanly—avoiding single-writer lock contention.
3. **Repository Abstraction (`storage/metadata_repo.py`):** All OLTP queries (`runs`, `snapshots`, parent→fork lineage) go through an explicit `MetadataRepository` protocol currently backed by `SQLite` (`WAL` mode), allowing clean migration to PostgreSQL later if multi-user cloud hosting is added.

---

## 5. Frontend 60 FPS Rendering & Shader Pipeline

To prevent React reconciliation from ruining 60 FPS WebGL performance during `2 Hz–10 Hz` backend ticks:

### 5.1 Mutable Ref Buffer vs. React State
* **`simFrameBuffer.ts` (Mutable Non-React Cache):** Holds `T_prev`, `T_curr`, `lastReceiveMs`, `tickIntervalMs`, a reusable `Uint8Array(64 * 64 * 4)` backing a single `THREE.DataTexture` (uploaded via `needsUpdate = true` only when a binary frame arrives), and pre-allocated typed arrays for organism/tendril shader uniforms.
* **`uiStore.ts` (Zustand):** Receives throttled summary metrics (e.g., Biomass balance, Apex Vitality, Maturity Stage, alert badges, selected organism telemetry) so React re-renders stay sparse (`<= 2–4 Hz` or on user click) while `useFrame` runs unhindered at **60 FPS**.

### 5.2 Procedural 3D & GLSL Visual Architecture
* **Seabed Terrain:** Visual `88×88` terrain shader (`SeabedMesh.tsx`) paired with a lightweight `20×20` raycast collider for responsive orbit dragging, driven by the `64×64` RGBA `DataTexture` (`R = Bio-Energy`, `G = Biomass`, `B = Toxicity`, `A = Geothermal Seam`).
* **Procedural Species Builders:** Every species composes smooth procedural Three.js geometry (crystal prisms, fluted coral gills, basalt collars, volcanic magma cones, lotus petals, twisting helices) with PBR texture maps, Sobel normal maps, and shared GLSL Fresnel/blueprint uniforms.
* **Vascular Tendrils & Advected Particles:** `CatmullRomCurve3` → `TubeGeometry` with custom vertex pulsing (`uBackpressure` swell and warning tint) paired with instanced data motes moving smoothly along curve tangents in `useFrame`.
* **Client-Side Boid Micro-Fauna:** Backend emits compact micro-fauna population anchors; frontend animates smooth flocking orbits (*Signal Spores*), gradient-seeking darts (*Scavenger Motes*), and erratic swarms (*Drift Mites*) using `InstancedMesh` transforms.
* **Post-Processing:** `<SMAA />` anti-aliasing inside `<EffectComposer multisampling={0}>` (compatible with WebGL2 ANGLE), selective `<Bloom />`, and underwater atmospheric depth haze.

---

## 6. Extension Points

* **AI & Scripted Analysis:** All analytical computations sit behind stateless Python services (`analytics/*`) querying DuckDB and Parquet.
* **Custom Organisms:** `SpeciesDefinition` in `simulation/registry.py` separates parameters from engine loops so new organisms and schema rules can be registered cleanly.
