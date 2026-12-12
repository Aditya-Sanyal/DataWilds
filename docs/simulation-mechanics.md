# DataWilds — Simulation Mechanics

**Related Docs:** [Species Catalogue](./species-catalogue.md) | [Technical Architecture](./architecture.md)

---

## 1. Determinism & Tick Execution Pipeline

The simulation engine runs in discrete logical ticks (`t = 0, 1, 2, ...`) decoupled from the 60 FPS frontend renderer.

### 1.1 Determinism Contract
* All stochastic operations (terrain generation, producer signal noise, disturbance scheduling, drift mutations, micro-fauna spawning) derive strictly from a single explicit `numpy.random.Generator(PCG64(run_seed))` state held inside `WorldState`.
* Player actions (`seed_organism`, `uproot_organism`, `snip_tendril`, `place_pheromone_nudge`, `inject_shock`) are validated and applied at the boundary of tick `t` in canonical sequence order and persisted to the event log.
* **Invariant:** Re-running `(run_seed, config, intervention_log)` or forking from snapshot `S_t` produces bit-identical trajectories across headless Python tests, live sessions, and counterfactual A/B comparisons.

### 1.2 Ordered 9-Step Tick Lifecycle

```mermaid
flowchart TD
    T1["1. Apply Queued Player Interventions"] --> T2["2. Update Disturbance Director & Cycles"]
    T2 --> T3["3. Regenerate Bio-Energy & Diffuse/Advect Toxicity & Biomass Grids"]
    T3 --> T4["4. Producer Emission (Signal Micro-Batches)"]
    T4 --> T5["5. Topological Sort & Tendril Transport (Latency, Backpressure, Expiry)"]
    T5 --> T6["6. Transformer & Storage Processing (Scrub, Join, Stabilize, Waste -> Toxicity)"]
    T6 --> T7["7. Decomposer & Micro-Fauna Pass (Toxicity -> Biomass, Mite Amplification)"]
    T7 --> T8["8. Apex Consumer Evaluation, Vitality Update & Maturity Check"]
    T8 --> T9["9. Chemotaxis Tendril Growth/Pruning + Emit Structured Tick Events"]
```

---

## 2. Spatial Resource Fields (`64×64` Float32 Grids)

Each world represents an `L × L` (`64×64`) terrain cell grid over continuous world coordinates `(x, z)`:

### 2.1 Elevation & Hydrological Gradient
* Static seeded heightmap `H[y, x] ∈ [0.0, 1.0]` computed via multi-octave simplex/value noise + sculpted abyssal ridges and basin bowls.
* Precomputed static gradient vector `∇H[y, x]` routes ambient toxicity downhill toward depressions.

### 2.2 Bio-Energy Grid `E[y, x]`
* Geothermal seams define fixed local regeneration capacity `E_max[y, x]`.
* Each tick:
  1. Regeneration: `E += r_E * (E_max - E)` (modulated down locally during a `Geothermal Brownout` cycle).
  2. Consumption: Each anchored organism draws `energy_demand` across a local Gaussian footprint (`σ ≈ 2.5` cells).
  3. **Brownout Scaling:** If local available `E_avail < energy_demand`, organism effective processing capacity scales proportionally by `efficiency = clamp(E_avail / energy_demand, 0.15, 1.0)`, causing downstream queues to back up (**emergent backpressure**).

### 2.3 Toxicity Grid `X[y, x]` & Mass-Conserved Deposition
* Toxicity never spawns arbitrarily—it accumulates via **mass conservation** whenever data defects are scrubbed, dropped, expired in storage, or rejected at joins:
  * `ΔX_waste = k_tox * volume * (scrubbed_defect_fraction + expired_fraction)`
* Each tick on `X`:
  1. **Diffusion + Downhill Advection:** `X_next = X + D_X * ∇²X - α_slope * div(X * (-∇H))` (clamped at boundaries, conserving mass across the grid).
  2. **Decomposer Uptake:** *Detritivore Sponges* and *Scavenger Motes* actively consume local `X` within radius `R_clean` and convert it into **Biomass**: `ΔB_recycled = η_recycle * X_consumed`.
  3. **Slow Ambient Dissipation:** Tiny baseline deep-current dilution `X *= (1 - λ_dilute)` so small trace leaks self-heal while chronic waste forms persistent **Data Swamps** (`X > 0.55`).

### 2.4 Biomass Grid `B[y, x]` & Seeding Economy
* Terrain holds ambient `B` plus recycled `Biomass` pool credited to the reef substrate when *Detritivore Sponges* digest toxicity or when players reclaim partial Biomass by uprooting structures.

---

## 3. Signal Micro-Batch Schema & Transformation Math

Every active stream packet transmitted per tick is a compact `SignalMicroBatch`:

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `batch_id` | `uint64` | Deterministic unique batch ID |
| `schema_signature` | `str` | e.g., `"S_CYAN.v1"`, `"S_AMBER.v1"`, `"S_JOIN_CYAN_AMBER.v1"` |
| `lineage_path` | `tuple[str, ...]` | Ordered node IDs traversed (`origin -> ... -> current`) |
| `record_volume` | `float32` | Information throughput quantity |
| `created_tick` | `int32` | Tick produced (exact freshness `age = t - created_tick`) |
| `null_rate` | `float32` | Missing-value fraction `[0, 1]` |
| `duplicate_rate` | `float32` | Redundant record fraction `[0, 1]` |
| `corruption_rate` | `float32` | Malformed / poisoned record fraction `[0, 1]` |
| `mean`, `std` | `float32` | First two parametric moments of the live signal |
| `hist_8` | `float32[8]` | Normalized 8-bin probability sketch over `[0, 1]` (`Σ hist_8 = 1.0`) |

### 3.1 Producer Signal Generation
* Producers emit batches driven by a deterministic stochastic regime (`baseline_hist_8`, seasonal sine modulation, `noise_level`, and base defect rates).
* During a **Silent Spectral Drift** shock, a producer's generator smoothly shifts weight toward bimodal tails (or bumps `schema_signature` to `.v2`), often preserving `mean ≈ 0.50` while sharply distorting `hist_8`!

### 3.2 Transformation & Storage Rules
* **Filter Coral (ETL Cleaning & Dedupe):**
  * Consumes Bio-Energy proportional to incoming `record_volume`.
  * Reduces `null_rate`, `duplicate_rate`, and `corruption_rate` by `clean_efficiency * energy_factor` (smoothly tapers extreme tail bins in `hist_8`).
  * **Mass-Conserved Byproduct:** Scrubbed volume converts directly into local seabed Toxicity: `X_deposit = k_tox * record_volume * (Δnull + Δdupe + Δcorrupt)`.
* **Symbiotic Weaver (Windowed 2-Schema Join):**
  * Buffers incoming streams from 2 distinct compatible schema families across a sliding freshness window `W_join` ticks.
  * Matches pairs within `Δcreated_tick <= W_join`, emitting an **Enriched Composite Schema** (`hist_8` fused via weighted convolution, boosted nutritional yield for Apex Consumers).
  * Unmatched or expired tail batches dump straight into local **Toxicity**.
* **Adaptive Polyp (Drift & Schema Stabilizer):**
  * High Bio-Energy cost; applies histogram transport smoothing toward the downstream consumer's target baseline (`hist_8` damped toward reference) and bridges `.v2` schema mutations back into `.v1` compatibility.
* **Tidal Pool Basin (Hot Buffer) & Abyssal Archive Trench (Cold Retention):**
  * Smooth burst spikes (`Batch Geyser`) by absorbing surplus volume up to `buffer_capacity` and metering steady outflow down congested links.
  * **Staleness & Swamp Decay:** Buffered batches age every tick (`age = t - created_tick`). Once `age > retention_ttl`, batches expire into local **Toxicity** (`Tidal Basin` has tight TTL & rapid swamp risk; `Archive Trench` holds high capacity with slow decay unless neglected past max retention).

---

## 4. Analytical Telemetry & Drift Computations

All analytical readouts derive mathematically from `Parquet` event history and live `WorldState`:

1. **Tier 1 — Lineage & Live Flow Telemetry:** Exact upstream path reconstruction via `lineage_path` logs, measuring per-hop latency (`t - created_tick`), drop/expiration attribution, and toxicity mass accounting.
2. **Tier 2 — Statistical Drift & Anomaly Radar:**
   * **Population Stability Index (`PSI`):** Compares rolling live window `P` (`hist_8` over last 15 ticks) against organism baseline `Q` (`ε = 1e-4` floor):
     `PSI = Σ_{i=1..8} (p_i - q_i) * ln(p_i / q_i)`
     (`PSI < 0.10`: Calm · `0.10–0.25`: Precursor Watch · `> 0.25`: Significant Drift Alert).
   * **EWMA Control Charts:** Tracks exponentially weighted moving average + `±2.5σ` control bounds over throughput, latency, toxicity, and defect rates.
3. **Tier 3 — Keystone Graph Centrality & Counterfactual Forking:**
   * Builds a directed weighted `NetworkX.DiGraph` where edge weight reflects inverse headroom / throughput criticality.
   * Computes **betweenness centrality**, **articulation / cut-vertex fragility**, and **downstream consumer exposure** (`keystone_score`) to drive the 3D amber-gold Blueprint Lens.
   * **Counterfactual Forking:** Serializes exact `WorldState` + `PCG64` RNG state at tick `t_fork` into a child run; compares baseline vs. intervention trajectories using paired time-series deltas (`Δvitality`, `Δtoxicity`, `ΔPSI`).

---

## 5. Self-Organization & Tendril Rules

### 5.1 Autonomous Chemotaxis (Link Formation)
Organisms evaluate compatible candidate targets within `R_sense` (indexed fast via `scipy.spatial.cKDTree`) every `k_growth` ticks using an affinity score:
`A(u -> v) = w_compat * schema_compat(u, v) + w_headroom * target_headroom(v) + w_nudge * pheromone_boost(v) - w_dist * dist(u, v) - w_climb * max(0, H(v) - H(u))`
* Links form only above `A_min` threshold and never violate role directionality (e.g., Producers don't ingest from Apex Consumers).

### 5.2 Reinforcement, Overflow & Pruning
* **Reinforcement:** Link thickness `capacity_w` strengthens smoothly when clean throughput flows consistently (`backpressure < 0.6`, `corruption < 0.2`).
* **Emergent Overflow Sprouting:** When an organism's outbound link exceeds `queue_fill > 0.80` for `>= 4` consecutive ticks, it lowers its chemotaxis threshold to sprout a secondary overflow tendril toward a nearby `Tidal Basin` or alternate `Filter Coral`.
* **Natural Atrophy:** Idle tendrils (`flow ≈ 0` for `>= 25` ticks) or severely mismatched links shrink and naturally prune away.
* **Player Interventions (Free Triage):**
  * **Snip / Quarantine:** Immediately severs a tendril and places a temporary scar cooldown (`30 ticks`) preventing instant re-sprouting along the exact infected edge.
  * **Pheromone Nudge:** Places a temporary spatial beacon (`60 ticks`, radius `R_nudge`) adding `w_nudge` attraction toward the target structure.

---

## 6. Disturbance Director & Endogenous Cascades

| Shock / Cascade | Trigger Mechanism | Precursor Window | Ecological & Data Consequence |
| :--- | :--- | :--- | :--- |
| **Geothermal Brownout** | Deterministic Abyssal Cycle (seeded schedule) | 25 ticks (dimming seam flux) | Bio-Energy regeneration drops `-45%` in one zone → Filter Corals throttle → backpressure spikes |
| **Signal Noise Storm** | Abyssal Cycle or Ambient Shock | 25 ticks (rising EWMA null rate) | Producer `null_rate` & `corruption_rate` surge → Filter Corals shed heavy Toxicity runoff |
| **Silent Spectral Drift** | Abyssal Cycle or Source Mutation | 30–40 ticks (rising `PSI` 0.12→0.25+) | Distribution shifts bimodally or schema mutates `.v2` → `Harmonic Crowns` starve silently |
| **Burst Synchronization** | Endogenous when `>= 2` *Batch Geysers* phase-align | 20 ticks (cyclical phase convergence) | Simultaneous eruption spikes exceed unbuffered direct links → rapid overflow & drops |
| **Drift-Mite Bloom** | **Purely Endogenous:** local `Toxicity > 0.5` + `Drift` | Immediate micro-fauna visual cue | *Drift Mites* spawn and inject `+corruption_rate` along nearby tendrils until scavenged/snipped |

---

## 7. Master Mechanics Verification Matrix

| Mechanic | Influencing Variables | Impact on Other Organisms | Player Interaction | 3D Visual Cue | DE / DS Concept Demonstrated |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Spatial Resource Competition** | Terrain `E_max`, neighbor density, organism `energy_demand` | Throttles neighboring processors into backpressure | Space out heavy processors; place on hot seams | Dimming seam glow, slowing flow particles | Compute resource contention & brownouts |
| **Quality Decay & Toxicity** | Scrubbed defects, buffer TTL expiry, unmatched join inputs | Pollutes downhill basins; spawns Drift Mites | Seed *Detritivore Sponges*; avoid uphill waste | Chartreuse bubbling haze & Scavenger Motes | Data swamps, dead-letter waste & compaction |
| **Backpressure & Buffering** | `record_volume`, downstream capacity, burst phase | Stalls upstream producers; triggers overflow links | Snip/reroute or seed *Tidal Basin* nearby | Swollen pulsing crimson-orange tendrils | Stream backpressure & burst buffering |
| **Windowed Schema Join** | `schema_signature`, `W_join` freshness gap | Unmatched pairs rot into Toxicity | Tune link paths or add *Tidal Basin* timing buffer | Dual streams converging into bright gold link | Stream-to-stream windowed enrichment joins |
| **Spectral & Schema Drift** | Generator regime, shock schedule, `.v2` mutation | Bleaches *Harmonic Crowns* without warning | Catch `PSI > 0.12` early; deploy *Adaptive Polyp* | Magenta erratic sparks; pale bleached petals | Covariate/concept drift & schema evolution |
| **Autonomous Chemotaxis** | `dist`, `ΔH`, `schema_compat`, `headroom`, nudges | Dynamic rerouting & keystone bottlenecks | **Snip**, **Pheromone Nudge**, **Keystone Lens** | Growing/thickening splines; amber blueprint rings | Adaptive topology & graph centrality fragility |
| **Deterministic Forking** | `run_seed`, `WorldState` snapshot, intervention log | Branches whole reef trajectory cleanly | Save snapshot, test alternative fix, diff A/B | Counterfactual dual-chart Lab comparison | Reproducible pipelines & A/B experimentation |
