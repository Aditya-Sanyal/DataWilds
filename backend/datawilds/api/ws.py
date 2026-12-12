"""WebSocket JSON delta serializers and binary 0x4457 spatial field frame packer."""

from __future__ import annotations

import struct
from typing import Any

from ..simulation.models import Organism, Tendril, TickEvents, WorldState

BINARY_MAGIC = 0x4457
BINARY_VERSION = 1


def pack_binary_grid_frame(tick_id: int, rgba_bytes: bytes, flags: int = 0) -> bytes:
    """Pack 8-byte little-endian header (magic 0x4457) + 64x64x4 Uint8 RGBA payload."""
    expected_len = 64 * 64 * 4
    if len(rgba_bytes) != expected_len:
        raise ValueError(f"Expected {expected_len} RGBA bytes, got {len(rgba_bytes)}")
    header = struct.pack("<HBBI", BINARY_MAGIC, BINARY_VERSION, flags & 0xFF, tick_id)
    return header + rgba_bytes


def serialize_organism(org: Organism) -> dict[str, Any]:
    return {
        "organism_id": org.organism_id,
        "species_id": org.species_id,
        "role": org.role,
        "x": round(org.x, 4),
        "z": round(org.z, 4),
        "health": round(org.health, 4),
        "bio_energy_draw": round(org.bio_energy_draw, 4),
        "efficiency": round(org.efficiency, 4),
        "buffer_fill": round(org.buffer_fill, 4),
        "local_toxicity": round(org.local_toxicity, 4),
        "psi_score": round(org.psi_score, 4),
        "mean": round(org.last_mean, 4),
        "std": round(org.last_std, 4),
        "hist_8": [round(float(v), 4) for v in org.rolling_hist_8],
        "schema_out": org.schema_out,
    }


def serialize_tendril(t: Tendril) -> dict[str, Any]:
    return {
        "edge_id": t.edge_id,
        "src_id": t.src_id,
        "dst_id": t.dst_id,
        "thickness": round(t.thickness, 4),
        "capacity": round(t.capacity, 3),
        "last_volume": round(t.last_volume, 3),
        "last_latency": round(t.last_latency, 3),
        "backpressure": round(t.backpressure, 4),
        "null_rate": round(t.null_rate, 4),
        "duplicate_rate": round(t.duplicate_rate, 4),
        "corruption_rate": round(t.corruption_rate, 4),
        "schema_signature": t.schema_signature,
        "is_overflow": t.is_overflow,
    }


def _disturbance_summary_fields(state: WorldState) -> dict[str, Any]:
    d = state.disturbance
    if d.phase == "precursor":
        eta = max(0, d.phase_duration - d.phase_tick)
    elif d.phase == "calm" and state.config.mode == "progression" and state.config.shock_intensity > 0:
        eta = max(0, d.next_event_tick - state.tick)
    else:
        eta = 0

    brownout_zone = (
        [round(d.zone_x, 2), round(d.zone_z, 2), round(d.zone_radius, 2)]
        if d.event_id == "geothermal_brownout" and d.phase in ("precursor", "active")
        else None
    )
    return {
        "disturbance_phase": d.phase,
        "disturbance_event": d.event_id,
        "disturbance_intensity": round(float(d.intensity), 3),
        "disturbance_eta": int(eta),
        "brownout_zone": brownout_zone,
    }


def _progression_summary_fields(state: WorldState) -> dict[str, Any]:
    consumers = [o for o in state.organisms.values() if o.is_alive and o.role == "consumer"]
    healthy_canopies = sum(1 for o in consumers if o.health >= 0.70)
    healthy_crowns = sum(
        1 for o in consumers if o.species_id == "harmonic_crown" and o.health >= 0.75
    )
    weaver_active = any(
        o.is_alive
        and o.species_id == "symbiotic_weaver"
        and o.health >= 0.60
        and o.efficiency >= 0.45
        and o.last_join_tick >= 0
        and (state.tick - o.last_join_tick) <= 14
        for o in state.organisms.values()
    )
    return {
        "stage1_streak": int(state.stage1_streak),
        "stage2_streak": int(state.stage2_streak),
        "stage3_streak": int(state.stage3_streak),
        "healthy_canopies": int(healthy_canopies),
        "healthy_crowns": int(healthy_crowns),
        "weaver_active": bool(weaver_active),
    }


def build_keyframe_message(run_id: str, state: WorldState) -> dict[str, Any]:
    """Serialize full world geometry and simulation state for load, reconnect, or fork."""
    consumers = [o for o in state.organisms.values() if o.is_alive and o.role == "consumer"]
    apex_vitality = (
        sum(o.health for o in consumers) / len(consumers) if consumers else 0.0
    )
    mean_tox = float(state.fields.toxicity.mean())

    return {
        "type": "keyframe",
        "run_id": run_id,
        "tick_id": state.tick,
        "mode": state.config.mode,
        "seed": state.config.seed,
        "grid_size": state.terrain.grid_size,
        "world_span": state.terrain.world_span,
        "terrain_height": [round(float(v), 4) for v in state.terrain.height.ravel()],
        "summary": {
            "tick": state.tick,
            "maturity_stage": state.maturity_stage,
            "apex_vitality": round(apex_vitality, 4),
            "total_biomass": round(state.total_biomass, 2),
            "mean_toxicity": round(mean_tox, 4),
            "active_organisms": len(state.organisms),
            "active_tendrils": len(state.tendrils),
            "active_shock": state.active_shock,
            **_disturbance_summary_fields(state),
            **_progression_summary_fields(state),
        },
        "organisms": [serialize_organism(state.organisms[k]) for k in sorted(state.organisms)],
        "tendrils": [serialize_tendril(state.tendrils[k]) for k in sorted(state.tendrils)],
        "nudges": [n.to_dict() for n in state.nudges],
        "fauna_anchors": [f.to_dict() for f in state.fauna_anchors],
    }


def build_tick_delta_message(
    prev_tick_id: int,
    prev_org_ids: set[str],
    prev_edge_ids: set[str],
    state: WorldState,
    events: TickEvents,
) -> dict[str, Any]:
    """Serialize compact tick delta referencing ``prev_tick_id`` for client continuity checks."""
    curr_org_ids = set(state.organisms)
    curr_edge_ids = set(state.tendrils)

    return {
        "type": "tick_delta",
        "tick_id": state.tick,
        "prev_tick_id": prev_tick_id,
        "summary": {
            "tick": state.tick,
            "maturity_stage": events.reef_summary["maturity_stage"],
            "apex_vitality": round(float(events.reef_summary["apex_vitality"]), 4),
            "total_biomass": round(float(events.reef_summary["total_biomass"]), 2),
            "mean_toxicity": round(float(events.reef_summary["mean_toxicity"]), 4),
            "active_organisms": events.reef_summary["active_organisms"],
            "active_tendrils": events.reef_summary["active_tendrils"],
            "active_shock": events.reef_summary["active_shock"],
            **_disturbance_summary_fields(state),
            **_progression_summary_fields(state),
        },
        "organisms_upsert": [serialize_organism(state.organisms[k]) for k in sorted(curr_org_ids)],
        "organisms_removed": sorted(prev_org_ids - curr_org_ids),
        "tendrils_upsert": [serialize_tendril(state.tendrils[k]) for k in sorted(curr_edge_ids)],
        "tendrils_removed": sorted(prev_edge_ids - curr_edge_ids),
        "nudges": [n.to_dict() for n in state.nudges],
        "fauna_anchors": [f.to_dict() for f in state.fauna_anchors],
        "alerts": events.alerts,
        "milestones": events.milestones,
    }
