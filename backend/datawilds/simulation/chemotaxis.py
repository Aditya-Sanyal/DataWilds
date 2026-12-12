"""Autonomous chemotaxis tendril growth, reinforcement, overflow, and pruning rules."""

from __future__ import annotations

import math

from collections import deque

import numpy as np
from scipy.spatial import cKDTree

from .models import Organism, Tendril, WorldState
from .registry import get_species

# Directed acyclic role connectivity rules (transformer tier + cycle check enforce DAG)
ROLE_TARGETS: dict[str, set[str]] = {
    "producer": {"transformer", "storage", "consumer"},
    "storage": {"transformer", "consumer"},
    "transformer": {"transformer", "storage", "consumer"},
    "decomposer": set(),
    "consumer": set(),
}

_TRANSFORMER_TIER: dict[str, int] = {
    "filter_coral": 0,
    "symbiotic_weaver": 1,
    "adaptive_polyp": 2,
}


def scar_key(src_id: str, dst_id: str) -> str:
    """Canonical directional key used for post-snip quarantine cooldowns."""
    return f"{src_id}->{dst_id}"


def _would_create_cycle(src_id: str, dst_id: str, out_edges: dict[str, list[Tendril]]) -> bool:
    """Return True if adding src_id -> dst_id creates a directed cycle."""
    if src_id == dst_id:
        return True
    visited: set[str] = {dst_id}
    queue: deque[str] = deque([dst_id])
    while queue:
        curr = queue.popleft()
        if curr == src_id:
            return True
        for edge in out_edges.get(curr, ()):
            if edge.dst_id not in visited:
                visited.add(edge.dst_id)
                queue.append(edge.dst_id)
    return False


def _schema_compatibility(
    src: Organism,
    dst: Organism,
    in_families: dict[str, set[str]],
) -> float:
    dst_spec = get_species(dst.species_id)
    src_schema = src.schema_out or ""
    src_family = src_schema.split(".")[0]

    if dst.species_id == "symbiotic_weaver":
        existing = in_families.get(dst.organism_id, set())
        if src_family in {"S_CYAN", "S_AMBER"}:
            return 1.35 if src_family not in existing else 0.85
        return 0.35

    if dst.species_id == "adaptive_polyp":
        if src_schema.endswith(".v2") or src.psi_score > 0.20:
            return 1.35
        return 0.90

    if dst.species_id == "archive_trench":
        return 1.45 if src_family == "S_AMBER" else 0.95

    if dst.species_id == "tidal_basin":
        return 0.55 if src_family == "S_AMBER" else 1.0

    if dst.role in {"transformer", "storage"}:
        if src.species_id == "batch_geyser" and dst.species_id == "filter_coral":
            return 0.65
        return 1.0

    if not dst_spec.default_schema or src_schema == dst_spec.default_schema:
        return 1.25 if dst.species_id == "harmonic_crown" else 1.0
    if dst.species_id == "harmonic_crown":
        if src_family == "S_JOIN_CYAN_AMBER":
            return 0.95
        return -0.35
    if src_family == dst_spec.default_schema.split(".")[0]:
        return 0.65
    if dst.species_id == "canopy_bloom" and src_family == "S_JOIN_CYAN_AMBER":
        return 1.0 if src_schema.endswith(".v1") else 0.65
    return -0.35


def _nudge_boost_for_target(dst: Organism, state: WorldState) -> float:
    boost = 0.0
    for nudge in state.nudges:
        dist = math.hypot(dst.x - nudge.x, dst.z - nudge.z)
        if dist <= nudge.radius:
            boost += nudge.boost
    return boost


def update_tendrils(state: WorldState) -> None:
    """Update existing tendrils (reinforce/prune) and sprout new chemotaxis connections."""
    # 1. Tick down quarantine scars & pheromone nudges
    expired_scars = [k for k, rem in state.scar_cooldowns.items() if rem <= 1]
    for k in list(state.scar_cooldowns):
        state.scar_cooldowns[k] -= 1
    for k in expired_scars:
        state.scar_cooldowns.pop(k, None)

    active_nudges = []
    for n in state.nudges:
        n.remaining_ticks -= 1
        if n.remaining_ticks > 0:
            active_nudges.append(n)
    state.nudges = active_nudges

    # 2. Remove tendrils with dead/missing endpoints and update reinforcement/atrophy
    out_edges: dict[str, list[Tendril]] = {}
    existing_pairs: set[tuple[str, str]] = set()
    to_remove: list[str] = []

    for eid in sorted(state.tendrils):
        t = state.tendrils[eid]
        src = state.organisms.get(t.src_id)
        dst = state.organisms.get(t.dst_id)
        if src is None or dst is None or not src.is_alive or not dst.is_alive:
            to_remove.append(eid)
            continue

        t.age_ticks += 1
        src_spec = get_species(src.species_id)
        cap_scale = max(1.0, src_spec.base_throughput / 30.0)
        if t.last_volume > 0.5:
            t.idle_ticks = 0
            if t.backpressure < 0.65 and t.corruption_rate < 0.25:
                t.thickness = min(1.0, t.thickness + 0.015)
                t.capacity = (20.0 + t.thickness * 28.0) * cap_scale
        else:
            t.idle_ticks += 1
            t.thickness = max(0.0, t.thickness - 0.012)

        if t.backpressure > 0.80:
            t.high_bp_ticks += 1
        else:
            t.high_bp_ticks = max(0, t.high_bp_ticks - 1)

        if t.idle_ticks >= 25 or t.thickness <= 0.05:
            to_remove.append(eid)
            continue

        existing_pairs.add((t.src_id, t.dst_id))
        out_edges.setdefault(t.src_id, []).append(t)

    for eid in to_remove:
        state.tendrils.pop(eid, None)

    in_families: dict[str, set[str]] = {}
    for eid in sorted(state.tendrils):
        t = state.tendrils[eid]
        src_o = state.organisms.get(t.src_id)
        if src_o is not None and src_o.schema_out:
            in_families.setdefault(t.dst_id, set()).add(src_o.schema_out.split(".")[0])

    # 3. Spatial neighbor lookup via SciPy cKDTree over deterministic sorted alive organisms
    alive_ids = sorted(oid for oid, o in state.organisms.items() if o.is_alive)
    if len(alive_ids) < 2:
        return

    coords = np.array([[state.organisms[oid].x, state.organisms[oid].z] for oid in alive_ids], dtype=np.float64)
    tree = cKDTree(coords)

    for idx, src_id in enumerate(alive_ids):
        src = state.organisms[src_id]
        src_spec = get_species(src.species_id)
        if src_spec.max_out_links <= 0:
            continue

        current_out = out_edges.get(src_id, [])
        needs_overflow = any(t.high_bp_ticks >= 4 for t in current_out)
        allowed_links = src_spec.max_out_links + (1 if needs_overflow else 0)
        if len(current_out) >= allowed_links:
            continue

        allowed_roles = ROLE_TARGETS.get(src.role, set())
        if not allowed_roles:
            continue

        neighbor_indices = tree.query_ball_point(coords[idx], r=src_spec.sense_radius)
        h_src = state.terrain.sample_height(src.x, src.z)
        spore_bonus = 0.25 if src.health > 0.75 else 0.0

        best_score = -1e9
        best_dst: Organism | None = None

        for n_idx in neighbor_indices:
            dst_id = alive_ids[n_idx]
            if dst_id == src_id:
                continue
            if (src_id, dst_id) in existing_pairs:
                continue
            if scar_key(src_id, dst_id) in state.scar_cooldowns:
                continue

            dst = state.organisms[dst_id]
            if dst.role not in allowed_roles:
                continue
            if src.role == "transformer" and dst.role == "transformer":
                if _TRANSFORMER_TIER.get(src.species_id, 0) >= _TRANSFORMER_TIER.get(dst.species_id, 0):
                    continue
            if _would_create_cycle(src_id, dst_id, out_edges):
                continue

            compat = _schema_compatibility(src, dst, in_families)
            headroom = 1.0 - dst.buffer_fill
            nudge_boost = _nudge_boost_for_target(dst, state)
            dist = math.hypot(dst.x - src.x, dst.z - src.z)
            dist_pen = 0.55 * (dist / max(1.0, src_spec.sense_radius))
            h_dst = state.terrain.sample_height(dst.x, dst.z)
            climb_pen = 0.80 * max(0.0, h_dst - h_src)

            overflow_bias = 0.45 if (needs_overflow and dst.role == "storage") else 0.0
            score = (
                1.20 * compat
                + 0.70 * headroom
                + nudge_boost
                + spore_bonus
                + overflow_bias
                - dist_pen
                - climb_pen
            )
            if score > best_score or (math.isclose(score, best_score) and best_dst is not None and dst.organism_id < best_dst.organism_id):
                best_score = score
                best_dst = dst

        if best_dst is not None and best_score >= 0.55:
            eid = state.alloc_edge_id()
            cap_scale = max(1.0, src_spec.base_throughput / 30.0)
            init_thickness = 0.35
            new_t = Tendril(
                edge_id=eid,
                src_id=src_id,
                dst_id=best_dst.organism_id,
                thickness=init_thickness,
                capacity=(20.0 + init_thickness * 28.0) * cap_scale,
                schema_signature=src.schema_out,
                is_overflow=needs_overflow and len(current_out) >= src_spec.max_out_links,
            )
            state.tendrils[eid] = new_t
            existing_pairs.add((src_id, best_dst.organism_id))
            out_edges.setdefault(src_id, []).append(new_t)
            if src.schema_out:
                in_families.setdefault(best_dst.organism_id, set()).add(src.schema_out.split(".")[0])
