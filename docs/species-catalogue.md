# DataWilds — Species & Resource Catalogue

**Related Docs:** [Simulation Mechanics](./simulation-mechanics.md) | [Technical Architecture](./architecture.md)

---

## 1. Resource & Information Reference

| Name | Category | Storage / Grid | Core Law & Failure Mode |
| :--- | :--- | :--- | :--- |
| **Bio-Energy** | Physical Renewable | `64×64` spatial grid (`E[y, x]`) | Regenerates from geothermal seams; local overdraw reduces processor throughput (`efficiency < 1.0`), inducing backpressure. |
| **Biomass** | Physical Substrate | Grid + Reef Reserve (`B`) | Consumed to seed new organisms; replenished slowly on terrain, partially reclaimed via Uproot, and actively recycled from Toxicity by *Detritivore Sponges*. |
| **Toxicity** | Physical Byproduct | `64×64` spatial grid (`X[y, x]`) | Conserved waste from scrubbed defects, expired buffers, and failed joins; advects downhill into basins creating **Data Swamps** (`X > 0.55`). |
| **Signal Micro-Batch** | Structured Information | Link queues & node buffers | Carries schema signature, lineage path, volume, age, defect rates (`null`, `dupe`, `corrupt`), `mean/std`, and an `8-bin` probability sketch (`hist_8`). |

---

## 2. Anchored Organism Cast (V1: 10 Species)

All species parameters live in a declarative registry (`backend/datawilds/simulation/registry.py`) so new organisms can be added without modifying the core tick loop.

### 2.1 Producers (Data Sources)

| ID / Name | Unlock Stage | Niche Affinity | Bio-Energy | Behavior & Trade-Off | Procedural 3D Silhouette | DE / DS Analog |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `crystal_vent`<br>**Crystal Vent** | **Stage 0** (Starter) | Geothermal Seams | Low draw (`1.5/tick`) | Emits steady per-tick streams (`18 vol/tick`, mild noise/nulls). Predictable baseline telemetry. | Cluster of faceted cyan hexagonal crystal prisms + pulsing rising rings | Real-time event / telemetry stream |
| `batch_geyser`<br>**Batch Geyser** | **Stage 1** (Unlock) | Geothermal Seams | Moderate (`2.5/tick`) | Dormant for `12 ticks`, then erupts high-volume burst (`160 vol`). Overwhelms unbuffered direct links. | Wide stepped caldera cone with surging pressure rings | Scheduled batch ingestion / CDC dump |

### 2.2 Transformers (Processing & Cleaning)

| ID / Name | Unlock Stage | Niche Affinity | Bio-Energy | Behavior & Trade-Off | Procedural 3D Silhouette | DE / DS Analog |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `filter_coral`<br>**Filter Coral** | **Stage 0** (Starter) | Warm Seams / Mid-Slope | Moderate (`4.0/tick`) | Scrubs `85%` of `null_rate`, `duplicate_rate`, `corruption_rate`; deposits scrubbed mass straight into local **Toxicity**. | Tiered horizontal aquamarine fan-coral plates | ETL cleaning, validation & deduplication |
| `symbiotic_weaver`<br>**Symbiotic Weaver** | **Stage 1** (Unlock) | Sheltered Reef Terraces | Mod-High (`5.5/tick`) | Joins **2 distinct schemas** arriving within `W_join = 6 ticks` into an **Enriched Composite Schema**; unmatched tails rot to Toxicity. | Twin spiraling bioluminescent mycelial stems | Windowed stream-to-stream enrichment join |
| `adaptive_polyp`<br>**Adaptive Polyp** | **Stage 2** (Unlock) | High-Energy Seams | Heavy (`8.0/tick`) | Normalizes statistical distribution drift (`hist_8` transport) and adapts `.v2` schema mutations back into `.v1` compatibility. | Translucent pulsing sea-anemone dome with swaying tendrils | Schema evolution adapter & covariate stabilizer |

### 2.3 Storage Habitats (Buffering & Retention)

| ID / Name | Unlock Stage | Niche Affinity | Bio-Energy | Behavior & Trade-Off | Procedural 3D Silhouette | DE / DS Analog |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `tidal_basin`<br>**Tidal Pool Basin** | **Stage 0** (Starter) | Abyssal Depressions | Very Low (`0.8/tick`) | High ingress burst absorption (`cap 400`), short freshness TTL (`18 ticks`); expired backlog decays fast into a **Data Swamp**. | Sunken rocky bowl with calm sapphire luminous strata | Hot streaming buffer / message queue |
| `archive_trench`<br>**Abyssal Archive Trench** | **Stage 1** (Unlock) | Deep Basins | Low (`1.5/tick`) | Massive capacity (`cap 1800`) and long TTL (`90 ticks`) for batch smoothing; severe deep-swamp toxicity spike if left uncompacted past TTL. | Deep glowing stratified canyon fissure | Cold data lakehouse archive |

### 2.4 Decomposer (Remediation & Recycling)

| ID / Name | Unlock Stage | Niche Affinity | Bio-Energy | Behavior & Trade-Off | Procedural 3D Silhouette | DE / DS Analog |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `detritivore_sponge`<br>**Detritivore Sponge** | **Stage 0** (Starter) | Basins / Downhill Runoff | Low (`1.2/tick`) | Absorbs ambient `Toxicity` within local radius `R_clean` and converts it into **Biomass** + spawns *Scavenger Motes*. | Porous bioluminescent emerald-teal sponge mound | Dead-letter remediation, vacuum & compaction |

### 2.5 Apex Consumers (Ecosystem Health & Value Targets)

| ID / Name | Unlock Stage | Niche Affinity | Bio-Energy | Behavior & Trade-Off | Procedural 3D Silhouette | DE / DS Analog |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `canopy_bloom`<br>**Canopy Bloom** | **Stage 0** (Starter) | Sheltered Reef Terraces | Low (`1.0/tick`) | Thrives on low-latency (`age <= 10`), reasonably clean (`corrupt < 0.12`) single-stream flow; wilts quickly under backpressure. | Tall translucent lotus-like bloom glowing warm gold & pearl-cyan | Real-time operational dashboard / service |
| `harmonic_crown`<br>**Harmonic Lotus Crown** | **Stage 2** (Unlock) | High Sheltered Terraces | Low (`1.5/tick`) | Demands **Enriched Composite Schemas**, ultra-low defects (`< 0.03`), and `PSI < 0.15`; silently bleaches when upstream drifts. | Multi-tiered ornate golden crown canopy with orbital halo motes | High-precision statistical consumer / decision engine |

---

## 3. Functional Mobile Micro-Fauna (V1: 3 Types)

Micro-fauna are **simulation-coupled agents** (simulated logically as lightweight population/steering records on backend, rendered as smooth 60 FPS `InstancedMesh` boids on frontend):

| ID / Name | Introduction | Spawn / Persistence Rule | Ecological Simulation Effect | Visual Shader Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `signal_spores`<br>**Signal Spores** | **Stage 0** | Orbit structures maintaining high health (`> 0.75`) and clean output | Provide `+15%` local chemotaxis affinity boost encouraging healthy tendril formation | Soft drifting cyan-gold glowing motes swirling calmly around canopies |
| `scavenger_motes`<br>**Scavenger Motes** | **Stage 0** | Emerge from active *Detritivore Sponges* when nearby `Toxicity > 0.15` | Swim directly down toxicity gradients to graze away Data Swamp pockets (`-0.02 Tox/tick`) | Fast-darting emerald bioluminescent wisps hovering over swamp haze |
| `drift_mites`<br>**Drift Mites** | **Stage 1+** | Emerge spontaneously when local `PSI > 0.25` or `Toxicity > 0.50` | Swarm stressed vents & swollen tendrils, injecting `+0.03 corruption_rate` per tick until cleansed or quarantined | Erratic jagged violet-magenta micro-swarms pulsing around infected nodes |

---

## 4. Extensibility

Organisms register via structured definitions (`role`, `energy_demand`, `input_schema_policy`, `max_out_links`, `sense_radius`, `default_schema`), making it straightforward to add custom producer regimes, specialized consumers, or new environmental triggers while preserving replay compatibility on existing runs.
