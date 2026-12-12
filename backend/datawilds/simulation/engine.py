"""Fixed-tick ecological simulation engine for DataWilds."""

from __future__ import annotations

import json
from collections import deque

import numpy as np

from .chemotaxis import scar_key, update_tendrils
from .disturbance import apply_shock_command, step_disturbance_director
from .fields import SpatialFields
from .microbatch import (
    TOXICITY_MASS_SCALE,
    compute_psi,
    emit_producer_batch,
    normalize_hist,
    process_storage_basin,
    transform_adaptive_polyp,
    transform_filter_coral,
    transform_symbiotic_weaver,
)
from .models import (
    BASELINE_HIST_8,
    Intervention,
    MicroFaunaAnchor,
    Organism,
    PheromoneNudge,
    SignalMicroBatch,
    TickEvents,
    WorldConfig,
    WorldState,
)
from .registry import get_species
from .rng import SimRNG
from .terrain import generate_terrain


class SimulationEngine:
    """Stateless orchestrator advancing WorldState deterministically tick-by-tick."""

    def create_initial_world(
        self,
        config: WorldConfig,
        bootstrap_starter_reef: bool = True,
    ) -> WorldState:
        """Initialize a seeded seabed, fields, and optional Genesis starter reef."""
        terrain = generate_terrain(
            seed=config.seed,
            grid_size=config.grid_size,
            world_span=config.world_span,
        )
        fields = SpatialFields.from_terrain(terrain)
        rng = SimRNG(config.seed)
        state = WorldState(
            config=config,
            rng=rng,
            terrain=terrain,
            fields=fields,
            maturity_stage=2 if config.mode == "sandbox" else 0,
            total_biomass=9999.0 if config.infinite_biomass else 60.0,
        )

        if bootstrap_starter_reef:
            starters = [
                ("crystal_vent", -10.0, -1.5),
                ("filter_coral", -2.5, 0.5),
                ("tidal_basin", 1.5, 5.5),
                ("detritivore_sponge", 4.2, 6.2),
                ("canopy_bloom", 8.8, -1.0),
            ]
            for sp_id, x, z in starters:
                self._spawn_organism(state, sp_id, x, z, charge_biomass=False)

        return state

    def _spawn_organism(
        self,
        state: WorldState,
        species_id: str,
        x: float,
        z: float,
        charge_biomass: bool = True,
    ) -> Organism | None:
        spec = get_species(species_id)
        if state.config.mode == "progression" and spec.unlock_stage > state.maturity_stage:
            return None
        if charge_biomass and not state.config.infinite_biomass:
            if state.total_biomass < spec.biomass_cost:
                return None
            state.total_biomass -= spec.biomass_cost

        gx, gz = state.terrain.world_to_grid(x, z)
        oid = state.alloc_org_id()
        org = Organism(
            organism_id=oid,
            species_id=species_id,
            role=spec.role,
            x=float(x),
            z=float(z),
            grid_x=gx,
            grid_z=gz,
            health=0.88,
            schema_out=spec.default_schema,
            baseline_hist_8=BASELINE_HIST_8,
            rolling_hist_8=BASELINE_HIST_8,
        )
        state.organisms[oid] = org
        return org

    def _apply_interventions(
        self, state: WorldState, interventions: list[Intervention]
    ) -> list[dict]:
        """Step 1: Apply player actions cleanly at tick boundary (triage is always free)."""
        rows: list[dict] = []
        for seq, action in enumerate(interventions):
            applied = False
            if action.action_type == "seed_organism" and action.species_id and action.x is not None and action.z is not None:
                org = self._spawn_organism(state, action.species_id, action.x, action.z, charge_biomass=True)
                applied = org is not None
            elif action.action_type == "uproot" and action.target_id:
                org = state.organisms.get(action.target_id)
                if org is not None and org.is_alive:
                    org.is_alive = False
                    spec = get_species(org.species_id)
                    if not state.config.infinite_biomass:
                        state.total_biomass += spec.biomass_cost * 0.5
                    # Remove incident tendrils immediately
                    for eid in [
                        k for k, t in state.tendrils.items()
                        if t.src_id == org.organism_id or t.dst_id == org.organism_id
                    ]:
                        state.tendrils.pop(eid, None)
                    state.organisms.pop(org.organism_id, None)
                    applied = True
            elif action.action_type == "snip_tendril" and action.target_id:
                t = state.tendrils.pop(action.target_id, None)
                if t is not None:
                    state.scar_cooldowns[scar_key(t.src_id, t.dst_id)] = 30
                    applied = True
            elif action.action_type == "place_nudge" and action.x is not None and action.z is not None:
                nid = state.alloc_nudge_id()
                state.nudges.append(
                    PheromoneNudge(
                        nudge_id=nid,
                        x=float(action.x),
                        z=float(action.z),
                        radius=float(action.params.get("radius", 5.5)),
                        remaining_ticks=int(action.params.get("duration", 60)),
                        boost=float(action.params.get("boost", 1.6)),
                    )
                )
                applied = True
            elif action.action_type == "inject_shock":
                shock = str(action.params.get("shock", ""))
                phase = str(action.params.get("phase", "active"))
                apply_shock_command(state, shock, phase=phase)
                applied = True

            if applied:
                rows.append(
                    {
                        "tick": state.tick,
                        "seq": seq,
                        "action_type": action.action_type,
                        "target_id": action.target_id or "",
                        "x": float(action.x) if action.x is not None else 0.0,
                        "z": float(action.z) if action.z is not None else 0.0,
                        "params_json": json.dumps(action.params, sort_keys=True),
                    }
                )
        return rows

    def _topological_order(self, state: WorldState) -> list[str]:
        alive_ids = sorted(oid for oid, o in state.organisms.items() if o.is_alive)
        indeg: dict[str, int] = {oid: 0 for oid in alive_ids}
        adj: dict[str, list[str]] = {oid: [] for oid in alive_ids}
        for eid in sorted(state.tendrils):
            t = state.tendrils[eid]
            if t.src_id in adj and t.dst_id in indeg:
                adj[t.src_id].append(t.dst_id)
                indeg[t.dst_id] += 1

        q = deque(sorted(oid for oid, deg in indeg.items() if deg == 0))
        order: list[str] = []
        while q:
            u = q.popleft()
            order.append(u)
            for v in sorted(adj[u]):
                indeg[v] -= 1
                if indeg[v] == 0:
                    q.append(v)

        # Fallback append any cycle nodes deterministically
        seen = set(order)
        for oid in alive_ids:
            if oid not in seen:
                order.append(oid)
        return order

    def step(
        self,
        state: WorldState,
        interventions: list[Intervention] | None = None,
    ) -> TickEvents:
        """Advance WorldState deterministically by one logical tick."""
        state.tick += 1
        tick = state.tick

        # 1. Apply queued player interventions
        intervention_rows = self._apply_interventions(state, interventions or [])

        # 2. Update scheduled and manual disturbance state
        drift_level, noise_boost, brownout_mask, burst_volume_scale, director_alerts = (
            step_disturbance_director(state)
        )

        # 3. Update spatial bio-energy, biomass, and toxicity grids
        state.fields.step_fields(state.terrain, brownout_mask=brownout_mask)

        # Local Bio-Energy draw per organism
        for oid in sorted(state.organisms):
            org = state.organisms[oid]
            if not org.is_alive:
                continue
            org.age_ticks += 1
            spec = get_species(org.species_id)
            drawn, eff = state.fields.consume_energy(org.grid_x, org.grid_z, spec.energy_demand)
            org.bio_energy_draw = drawn
            org.efficiency = eff
            org.local_toxicity = state.fields.sample_local_toxicity(org.grid_x, org.grid_z)

        # 4-6. Emit producer batches and route flows through processing and storage
        incoming_map: dict[str, list[SignalMicroBatch]] = {oid: [] for oid in state.organisms}
        out_edges: dict[str, list[str]] = {oid: [] for oid in state.organisms}
        for eid in sorted(state.tendrils):
            t = state.tendrils[eid]
            out_edges.setdefault(t.src_id, []).append(eid)
            # Reset tick transport counters before processing
            t.last_volume = 0.0
            t.backpressure = 0.0

        scrubbed_waste_mass = 0.0
        expired_waste_mass = 0.0
        deposited_toxicity = 0.0
        infested_ids = {
            oid
            for oid, o in state.organisms.items()
            if o.is_alive and (o.psi_score > 0.55 or o.local_toxicity > 0.45)
        }
        weaver_emitted: dict[str, bool] = {}

        for oid in self._topological_order(state):
            org = state.organisms[oid]
            spec = get_species(org.species_id)
            in_batches = incoming_map.get(oid, [])
            emitted_batches: list[SignalMicroBatch] = []

            if org.role == "producer":
                b = emit_producer_batch(
                    org=org,
                    batch_id=state.alloc_batch_id(),
                    tick=tick,
                    rng=state.rng,
                    spec=spec,
                    drift_level=drift_level,
                    noise_boost=noise_boost,
                )
                if b is not None:
                    if org.species_id == "batch_geyser" and burst_volume_scale != 1.0:
                        b.record_volume = float(b.record_volume * burst_volume_scale)
                    emitted_batches.append(b)
                    org.schema_out = b.schema_signature
                    org.rolling_hist_8 = b.hist_8
                    org.last_mean = b.mean
                    org.last_std = b.std
                    org.psi_score = compute_psi(b.hist_8, org.baseline_hist_8)
                    org.health = float(np.clip(0.85 * org.health + 0.15 * org.efficiency, 0.1, 1.0))

            elif org.role == "transformer":
                if org.species_id == "symbiotic_weaver":
                    emitted_batches, scrub_w, exp_w, fill = transform_symbiotic_weaver(
                        org, in_batches, tick, spec, state.alloc_batch_id
                    )
                    scrubbed_waste_mass += scrub_w
                    expired_waste_mass += exp_w
                    total_w = scrub_w + exp_w
                    if total_w > 0.0:
                        deposited_toxicity += state.fields.deposit_toxicity(
                            org.grid_x, org.grid_z, total_w * TOXICITY_MASS_SCALE
                        )
                    if emitted_batches:
                        weaver_emitted[oid] = True
                        org.last_join_tick = tick
                        last_b = emitted_batches[-1]
                        org.schema_out = last_b.schema_signature
                        org.rolling_hist_8 = last_b.hist_8
                        org.last_mean = last_b.mean
                        org.last_std = last_b.std
                        org.psi_score = compute_psi(last_b.hist_8, org.baseline_hist_8)
                    org.buffer_fill = fill
                elif org.species_id == "adaptive_polyp":
                    for b in in_batches:
                        stabilized, waste_mass = transform_adaptive_polyp(org, b, org.efficiency, spec)
                        scrubbed_waste_mass += waste_mass
                        if waste_mass > 0.0:
                            deposited_toxicity += state.fields.deposit_toxicity(
                                org.grid_x, org.grid_z, waste_mass * TOXICITY_MASS_SCALE
                            )
                        emitted_batches.append(stabilized)
                    if emitted_batches:
                        last_b = emitted_batches[-1]
                        org.schema_out = last_b.schema_signature
                        org.rolling_hist_8 = last_b.hist_8
                        org.last_mean = last_b.mean
                        org.last_std = last_b.std
                        org.psi_score = compute_psi(last_b.hist_8, org.baseline_hist_8)
                        org.buffer_fill = float(np.clip(sum(b.record_volume for b in in_batches) / max(1.0, spec.base_throughput), 0.0, 1.0))
                    else:
                        org.buffer_fill = 0.0
                else:
                    for b in in_batches:
                        cleaned, waste_mass = transform_filter_coral(org, b, org.efficiency, spec)
                        scrubbed_waste_mass += waste_mass
                        if waste_mass > 0.0:
                            deposited_toxicity += state.fields.deposit_toxicity(
                                org.grid_x, org.grid_z, waste_mass * TOXICITY_MASS_SCALE
                            )
                        emitted_batches.append(cleaned)
                    if emitted_batches:
                        last_b = emitted_batches[-1]
                        org.schema_out = last_b.schema_signature
                        org.rolling_hist_8 = last_b.hist_8
                        org.last_mean = last_b.mean
                        org.last_std = last_b.std
                        org.psi_score = compute_psi(last_b.hist_8, org.baseline_hist_8)
                        org.buffer_fill = float(np.clip(sum(b.record_volume for b in in_batches) / max(1.0, spec.base_throughput), 0.0, 1.0))
                    else:
                        org.buffer_fill = 0.0
                tox_pen = max(0.0, org.local_toxicity - 0.35) * 0.12
                org.health = float(np.clip(0.88 * org.health + 0.12 * org.efficiency - tox_pen, 0.05, 1.0))

            elif org.role == "storage":
                emitted_batches, exp_waste, fill = process_storage_basin(org, in_batches, tick, spec)
                expired_waste_mass += exp_waste
                if exp_waste > 0.0:
                    deposited_toxicity += state.fields.deposit_toxicity(
                        org.grid_x, org.grid_z, exp_waste * TOXICITY_MASS_SCALE
                    )
                org.buffer_fill = fill
                if emitted_batches:
                    last_b = emitted_batches[-1]
                    org.schema_out = last_b.schema_signature
                    org.rolling_hist_8 = last_b.hist_8
                    org.last_mean = last_b.mean
                    org.last_std = last_b.std
                    org.psi_score = compute_psi(last_b.hist_8, org.baseline_hist_8)
                swamp_pen = max(0.0, org.local_toxicity - 0.55) * 0.10
                org.health = float(np.clip(0.92 * org.health + 0.08 * (1.0 - fill * 0.4) - swamp_pen, 0.05, 1.0))

            elif org.role == "consumer":
                if in_batches:
                    total_in = sum(b.record_volume for b in in_batches)
                    mean_corr = sum(b.corruption_rate * b.record_volume for b in in_batches) / max(1e-6, total_in)
                    mean_age = sum((tick - b.created_tick) * b.record_volume for b in in_batches) / max(1e-6, total_in)
                    last_b = in_batches[-1]
                    org.rolling_hist_8 = last_b.hist_8
                    org.last_mean = last_b.mean
                    org.last_std = last_b.std
                    org.psi_score = compute_psi(last_b.hist_8, org.baseline_hist_8)
                    org.buffer_fill = float(np.clip(total_in / max(1.0, spec.base_throughput), 0.0, 1.0))

                    if org.species_id == "harmonic_crown":
                        joined_vol = sum(b.record_volume for b in in_batches if b.schema_signature.startswith("S_JOIN_CYAN_AMBER"))
                        if joined_vol > 0.0:
                            org.last_join_tick = tick
                        v1_vol = sum(b.record_volume for b in in_batches if b.schema_signature.endswith(".v1"))
                        recent_join = org.last_join_tick >= 0 and (tick - org.last_join_tick) <= 14
                        join_ratio = 1.0 if (joined_vol > 0.0 or recent_join) else 0.0
                        v1_ratio = v1_vol / max(1e-6, total_in)
                        schema_fit = (0.20 + 0.80 * join_ratio) * (0.45 + 0.55 * v1_ratio)
                        clean_bonus = max(0.0, 1.0 - min(1.0, mean_corr * 5.0))
                        fresh_bonus = 1.0 if mean_age <= spec.retention_ttl else max(0.2, 1.0 - (mean_age - spec.retention_ttl) * 0.10)
                        drift_pen = max(0.0, org.psi_score - 0.22) * 0.65
                        raw_target = (0.55 * clean_bonus + 0.45 * fresh_bonus) * schema_fit
                    else:
                        v1_vol = sum(b.record_volume for b in in_batches if b.schema_signature.endswith(".v1"))
                        v1_ratio = v1_vol / max(1e-6, total_in)
                        schema_fit = 0.65 + 0.35 * v1_ratio
                        clean_bonus = (1.0 - min(1.0, mean_corr * 4.0)) * schema_fit
                        fresh_bonus = 1.0 if mean_age <= spec.retention_ttl else max(0.2, 1.0 - (mean_age - spec.retention_ttl) * 0.08)
                        drift_pen = max(0.0, org.psi_score - 0.15) * 0.65
                        raw_target = 0.55 * clean_bonus + 0.45 * fresh_bonus

                    tox_pen = max(0.0, org.local_toxicity - 0.30) * 0.35
                    target_h = float(np.clip(raw_target - drift_pen - tox_pen, 0.05, 1.0))
                    org.health = float(np.clip(0.80 * org.health + 0.20 * target_h, 0.05, 1.0))
                else:
                    org.buffer_fill = 0.0
                    org.health = float(np.clip(org.health - 0.025, 0.05, 1.0))

            # Distribute emitted_batches across outbound tendrils
            eids = out_edges.get(oid, [])
            if emitted_batches and eids:
                # Prefer non-overflow primary edges unless overflow pressure rises
                share_n = len(eids)
                bloom_active = (
                    state.disturbance.event_id == "drift_mite_bloom"
                    and state.disturbance.phase == "active"
                )
                mite_corr_boost = (
                    0.055 if (oid in infested_ids or bloom_active) else 0.0
                )
                for eid in eids:
                    t = state.tendrils[eid]
                    total_share_vol = sum(b.record_volume for b in emitted_batches) / share_n
                    bp = float(np.clip(total_share_vol / max(1.0, t.capacity), 0.0, 1.0))
                    # Also factor downstream buffer pressure into backpressure
                    dst = state.organisms.get(t.dst_id)
                    if dst is not None and dst.role in {"storage", "transformer"}:
                        bp = float(np.clip(max(bp, dst.buffer_fill * 0.9), 0.0, 1.0))

                    transmitted_vol = min(total_share_vol, t.capacity)
                    scale = transmitted_vol / max(1e-6, total_share_vol)
                    for b in emitted_batches:
                        slice_vol = (b.record_volume / share_n) * scale
                        if slice_vol <= 1e-5:
                            continue
                        incoming_map[t.dst_id].append(
                            SignalMicroBatch(
                                batch_id=b.batch_id,
                                schema_signature=b.schema_signature,
                                lineage_path=b.lineage_path,
                                record_volume=float(slice_vol),
                                created_tick=b.created_tick,
                                null_rate=b.null_rate,
                                duplicate_rate=b.duplicate_rate,
                                corruption_rate=float(min(0.95, b.corruption_rate + mite_corr_boost)),
                                mean=b.mean,
                                std=b.std,
                                hist_8=b.hist_8,
                            )
                        )

                    last_b = emitted_batches[-1]
                    t.last_volume = float(transmitted_vol)
                    t.last_latency = float(max(1, tick - last_b.created_tick))
                    t.backpressure = bp
                    t.null_rate = last_b.null_rate
                    t.duplicate_rate = last_b.duplicate_rate
                    t.corruption_rate = float(min(0.95, last_b.corruption_rate + mite_corr_boost))
                    t.schema_signature = last_b.schema_signature
                    t.lineage_path = last_b.lineage_path

        # 7. Decomposers and micro-fauna anchors (recycle toxicity into biomass)
        reclaimed_toxicity = 0.0
        recycled_biomass = 0.0
        fauna_anchors: list[MicroFaunaAnchor] = []

        tox_grid = state.fields.toxicity
        peak_flat = int(np.argmax(tox_grid))
        peak_gz, peak_gx = divmod(peak_flat, state.terrain.grid_size)
        peak_x, peak_z = state.terrain.grid_to_world(peak_gx, peak_gz)
        peak_tox = float(tox_grid[peak_gz, peak_gx])

        for oid in sorted(state.organisms):
            org = state.organisms[oid]
            if not org.is_alive:
                continue
            spec = get_species(org.species_id)
            if org.role == "decomposer":
                rad_cells = max(2, int(round(spec.toxicity_radius / state.terrain.world_span * state.terrain.grid_size)))
                removed, gained = state.fields.consume_toxicity_recycle_biomass(
                    org.grid_x, org.grid_z, rad_cells, spec.detox_rate * org.efficiency
                )
                reclaimed_toxicity += removed
                recycled_biomass += gained
                if not state.config.infinite_biomass:
                    state.total_biomass += gained
                org.health = float(np.clip(0.85 * org.health + 0.15 * org.efficiency, 0.2, 1.0))

                if peak_tox > 0.08:
                    fauna_anchors.append(
                        MicroFaunaAnchor(
                            fauna_type="scavenger_motes",
                            x=org.x,
                            z=org.z,
                            target_x=peak_x,
                            target_z=peak_z,
                            count=min(16, 4 + int(peak_tox * 18)),
                            intensity=float(min(1.0, peak_tox * 1.4)),
                        )
                    )
            elif org.health > 0.72:
                fauna_anchors.append(
                    MicroFaunaAnchor(
                        fauna_type="signal_spores",
                        x=org.x,
                        z=org.z,
                        target_x=org.x,
                        target_z=org.z,
                        count=min(14, 4 + int(org.health * 10)),
                        intensity=org.health,
                    )
                )

            bloom_hit = (
                state.disturbance.event_id == "drift_mite_bloom"
                and state.disturbance.phase == "active"
                and org.role in {"producer", "transformer", "consumer"}
            )
            if org.psi_score > 0.55 or org.local_toxicity > 0.45 or bloom_hit:
                severity = float(
                    min(1.0, max(org.psi_score * 1.4, org.local_toxicity, 0.72 if bloom_hit else 0.0))
                )
                fauna_anchors.append(
                    MicroFaunaAnchor(
                        fauna_type="drift_mites",
                        x=org.x,
                        z=org.z,
                        target_x=org.x,
                        target_z=org.z,
                        count=min(20, (8 if bloom_hit else 6) + int(severity * 12)),
                        intensity=severity,
                    )
                )

        state.fauna_anchors = fauna_anchors

        # 8. Consumer vitality, biomass regeneration, and stage progression
        consumers = [o for o in state.organisms.values() if o.is_alive and o.role == "consumer"]
        apex_vitality = float(np.mean([o.health for o in consumers])) if consumers else 0.0
        mean_toxicity = float(np.mean(state.fields.toxicity))
        if not state.config.infinite_biomass:
            # Slow baseline ambient photosynthesis / reef Biomass accrual scaled by Apex Vitality
            state.total_biomass += 0.15 + 0.35 * apex_vitality

        milestones: list[dict] = []
        healthy_canopies = sum(1 for o in consumers if o.health >= 0.70)
        healthy_crowns = sum(
            1 for o in consumers if o.species_id == "harmonic_crown" and o.health >= 0.75
        )
        if state.maturity_stage == 0:
            if healthy_canopies >= 2 and mean_toxicity < 0.15:
                state.stage1_streak += 1
                if state.stage1_streak >= 20:
                    state.maturity_stage = 1
                    milestones.append({"tick": tick, "stage": 1, "name": "Thriving Canopy"})
            else:
                state.stage1_streak = max(0, state.stage1_streak - 1)
        elif state.maturity_stage == 1:
            weaver_active = any(
                o.is_alive
                and o.species_id == "symbiotic_weaver"
                and o.health >= 0.60
                and o.efficiency >= 0.45
                and (
                    weaver_emitted.get(o.organism_id, False)
                    or (o.last_join_tick >= 0 and (tick - o.last_join_tick) <= 14)
                )
                for o in state.organisms.values()
            )
            if weaver_active and healthy_canopies >= 2 and mean_toxicity < 0.18:
                state.stage2_streak += 1
                if state.stage2_streak >= 20:
                    state.maturity_stage = 2
                    milestones.append({"tick": tick, "stage": 2, "name": "Harmonic Biosphere"})
            else:
                state.stage2_streak = max(0, state.stage2_streak - 1)
        elif state.maturity_stage >= 2:
            if healthy_crowns >= 1 and apex_vitality >= 0.75 and mean_toxicity < 0.15:
                if state.stage3_streak < 20:
                    state.stage3_streak += 1
                    if state.stage3_streak >= 20 and state.config.mode == "progression":
                        milestones.append({"tick": tick, "stage": 3, "name": "Abyssal Sanctuary"})
            else:
                state.stage3_streak = max(0, state.stage3_streak - 1)

        # 9. Chemotaxis link updates and structured event output
        update_tendrils(state)

        alerts: list[dict] = list(director_alerts)
        if mean_toxicity > 0.35:
            alerts.append({"tick": tick, "kind": "data_swamp", "severity": "warning", "value": mean_toxicity})
        for oid in sorted(state.organisms):
            org = state.organisms[oid]
            if org.psi_score > 0.25:
                alerts.append({"tick": tick, "kind": "spectral_drift", "organism_id": oid, "value": org.psi_score})

        organism_rows = [
            {
                "tick": tick,
                "organism_id": o.organism_id,
                "species_id": o.species_id,
                "role": o.role,
                "x": float(o.x),
                "z": float(o.z),
                "health": float(o.health),
                "bio_energy_draw": float(o.bio_energy_draw),
                "efficiency": float(o.efficiency),
                "buffer_fill": float(o.buffer_fill),
                "local_toxicity": float(o.local_toxicity),
                "psi_score": float(o.psi_score),
                "mean": float(o.last_mean),
                "std": float(o.last_std),
                "hist_8": [float(v) for v in normalize_hist(o.rolling_hist_8)],
            }
            for o in (state.organisms[k] for k in sorted(state.organisms))
        ]

        tendril_rows = [
            {
                "tick": tick,
                "edge_id": t.edge_id,
                "src_id": t.src_id,
                "dst_id": t.dst_id,
                "schema_signature": t.schema_signature,
                "lineage_path": "/".join(t.lineage_path),
                "record_volume": float(t.last_volume),
                "age_latency": float(t.last_latency),
                "backpressure": float(t.backpressure),
                "thickness": float(t.thickness),
                "null_rate": float(t.null_rate),
                "duplicate_rate": float(t.duplicate_rate),
                "corruption_rate": float(t.corruption_rate),
                "is_overflow": bool(t.is_overflow),
            }
            for t in (state.tendrils[k] for k in sorted(state.tendrils))
        ]

        reef_summary = {
            "tick": tick,
            "maturity_stage": int(state.maturity_stage),
            "apex_vitality": apex_vitality,
            "total_biomass": float(state.total_biomass),
            "mean_toxicity": mean_toxicity,
            "active_organisms": len(state.organisms),
            "active_tendrils": len(state.tendrils),
            "active_shock": state.active_shock,
            "rng_checksum": state.rng.state_checksum(),
        }

        return TickEvents(
            tick=tick,
            organism_rows=organism_rows,
            tendril_rows=tendril_rows,
            intervention_rows=intervention_rows,
            reef_summary=reef_summary,
            alerts=alerts,
            milestones=milestones,
            scrubbed_waste_mass=scrubbed_waste_mass,
            expired_waste_mass=expired_waste_mass,
            deposited_toxicity=deposited_toxicity,
            reclaimed_toxicity=reclaimed_toxicity,
            recycled_biomass=recycled_biomass,
        )
