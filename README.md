# DataWilds

**DataWilds** is a 3D bioluminescent deep-reef simulation and local analytics workbench. Cultivate an ecosystem of data-processing organisms across a dynamic terrain grid, diagnose stream bottlenecks and silent distribution drift through 3D shader lenses and SQL telemetry, and fork deterministic timelines to compare interventions side by side.

![DataWilds Reef Overview](./docs/images/reef-overview.png)

---

## Overview

In DataWilds, pipelines behave like living reef flora. Producers emit micro-batches of structured records across autonomous chemotaxis tendrils, transformers clean and join streams while shedding mass-conserved toxicity runoff downhill, storage basins smooth burst traffic before batches go stale, and decomposers recycle waste back into biomass.

Behind the 3D WebGL scene runs a deterministic Python simulation paired with an embedded local analytical lakehouse (`SQLite` + `PyArrow`/`Parquet` + `DuckDB` + `NetworkX`). Every tick, spatial grid update, tendril flow, and player action is logged and queryable without external database servers.

![DataWilds Sanctuary and Organism Inspector](./docs/images/sanctuary-inspector.png)

---

## Features

- **Guided Expedition, 3-Chapter Campaign & Sandbox Mode:** Learn reef triage step by step, advance from *Thriving Canopy* through *Harmonic Biosphere* and *Abyssal Sanctuary*, or experiment freely in Sandbox mode with manual disturbance triggers.
- **Deterministic Simulation Engine:** Fixed-tick `PCG64` execution with spatial PDEs (`Bio-Energy`, `Biomass`, `Toxicity`), 10 distinct organism species, 3 micro-fauna classes, chemotaxis link growth/pruning, and replay-identical `.dw_snap` state snapshots.
- **5 Environmental Disturbances:** Survive and troubleshoot *Geothermal Brownouts*, *Signal Noise Storms*, *Silent Spectral Drift* (`PSI` shift), *Burst Synchronization*, and endogenous *Drift-Mite Blooms*.
- **Embedded Local Analytics Lab:**
  - **DuckDB** queries spanning hot in-memory Arrow buffers and zstd-compressed `Parquet` partitions.
  - **EWMA Control Bounds & PSI Drift Radar** to catch bimodal distribution drift before downstream consumers bleach.
  - **NetworkX Keystone Centrality** (`betweenness`, articulation points) and upstream lineage tracing.
  - **Counterfactual Timeline Forking** from any checkpoint to compare intervention outcomes (`Δvitality`, `Δtoxicity`, `ΔPSI`).
- **3D WebGL Renderer & Analytical Lenses:** React + Three.js (`@react-three/fiber`) scene with custom GLSL seabed, sky, swamp, tendril, and organism shaders, `<SMAA />` + selective `<Bloom />`, 60 FPS non-React state interpolation (`simFrameBuffer`), and visual lenses (`Reef`, `Energy`, `Toxicity`, `Lineage`, `Keystone`).

---

## Tech Stack

- **Backend & Simulation:** Python 3.11+, FastAPI, Uvicorn, Pydantic v2, NumPy, SciPy (`cKDTree`), Polars, PyArrow, DuckDB, NetworkX, SQLite (WAL mode)
- **Frontend & 3D:** React 18, TypeScript, Vite, Three.js, React Three Fiber, Drei, Postprocessing (`SMAA`, `Bloom`), Zustand, Tailwind CSS
- **Packaging:** Docker & Docker Compose (Nginx reverse-proxying `/api` and `/ws` to FastAPI)

---

## Quick Start

### Docker Compose

```bash
docker compose up --build
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) in your browser. Run metadata and Parquet telemetry persist locally under `./data` (gitignored).

### Local Development

**1. Backend (Python 3.11+)**

Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn datawilds.main:app --host 127.0.0.1 --port 8000
```

macOS / Linux:

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/uvicorn datawilds.main:app --host 127.0.0.1 --port 8000
```

**2. Frontend (Node.js 20+)**

```bash
cd frontend
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite proxies `/api` and `/ws` requests to `127.0.0.1:8000`. Press **`H`** at any time to toggle the HUD.

---

## Tests & Builds

**Backend suite (`pytest`):**

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

**Frontend typecheck and build:**

```bash
cd frontend
npx tsc --noEmit
npm run build
```

---

## Project Structure

```text
DataWilds/
├── docker-compose.yml
├── LICENSE
├── backend/
│   ├── Dockerfile
│   ├── pyproject.toml
│   ├── datawilds/
│   │   ├── main.py              # FastAPI app factory & CORS setup
│   │   ├── simulation/          # Pure fixed-tick PCG64 engine, fields, chemotaxis & registry
│   │   ├── storage/             # SQLite metadata repo, Arrow/Parquet lakehouse & snapshots
│   │   ├── analytics/           # DuckDB telemetry, EWMA/PSI drift, NetworkX centrality & diffs
│   │   └── api/                 # REST routes, async run manager & WebSocket binary/delta stream
│   └── tests/                   # Determinism, invariant, lakehouse, ecology & API test suites
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   ├── public/textures/         # PBR basalt, coral, magma & moss textures
│   └── src/
│       ├── api/                 # Typed REST client & WebSocket decoder
│       ├── store/               # Non-React frame buffer & Zustand UI store
│       ├── shaders/             # Custom GLSL terrain, organism, sky, swamp & tendril shaders
│       ├── scene/               # R3F 3D canvas, SMAA, meshes, particles & micro-fauna
│       └── hud/                 # Start screen, tutorial, toolbar, inspector & Analytics Lab
└── docs/                        # Architecture, simulation, species, schema & API docs
```

---

## Documentation

- [Technical Architecture](./docs/architecture.md)
- [Simulation Mechanics](./docs/simulation-mechanics.md)
- [Species & Resource Catalogue](./docs/species-catalogue.md)
- [Data Model & Storage](./docs/data-model.md)
- [API & WebSocket Reference](./docs/api-reference.md)

---

## License

Licensed under the [MIT License](./LICENSE).
