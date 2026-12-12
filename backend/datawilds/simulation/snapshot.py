"""Compressed deterministic .dw_snap ZIP archive serializer and restorer."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import numpy as np

from .disturbance import DisturbanceState
from .fields import SpatialFields
from .models import (
    MicroFaunaAnchor,
    Organism,
    PheromoneNudge,
    Tendril,
    WorldConfig,
    WorldState,
)
from .rng import SimRNG
from .terrain import TerrainData, generate_terrain


def save_snapshot(state: WorldState, path: Path) -> str:
    """Persist complete deterministic WorldState + RNG + 64x64 float32 fields as .dw_snap."""
    path.parent.mkdir(parents=True, exist_ok=True)
    state_hash = state.compute_state_hash()

    manifest = {
        "version": 1,
        "state_hash": state_hash,
        "config": {
            "seed": state.config.seed,
            "mode": state.config.mode,
            "grid_size": state.config.grid_size,
            "world_span": state.config.world_span,
            "shock_intensity": state.config.shock_intensity,
            "infinite_biomass": state.config.infinite_biomass,
        },
        "tick": state.tick,
        "maturity_stage": state.maturity_stage,
        "stage1_streak": state.stage1_streak,
        "stage2_streak": state.stage2_streak,
        "stage3_streak": state.stage3_streak,
        "total_biomass": state.total_biomass,
        "active_shock": state.active_shock,
        "disturbance": state.disturbance.to_dict(),
        "seqs": {
            "org": state.next_org_seq,
            "edge": state.next_edge_seq,
            "batch": state.next_batch_seq,
            "nudge": state.next_nudge_seq,
        },
        "organisms": [state.organisms[k].to_dict() for k in sorted(state.organisms)],
        "tendrils": [state.tendrils[k].to_dict() for k in sorted(state.tendrils)],
        "nudges": [n.to_dict() for n in state.nudges],
        "scar_cooldowns": {k: state.scar_cooldowns[k] for k in sorted(state.scar_cooldowns)},
        "fauna_anchors": [f.to_dict() for f in state.fauna_anchors],
    }

    rng_payload = state.rng.get_state()

    npz_buf = io.BytesIO()
    np.savez_compressed(
        npz_buf,
        bio_energy=state.fields.bio_energy,
        biomass=state.fields.biomass,
        toxicity=state.fields.toxicity,
    )

    tmp_path = path.with_suffix(".dw_snap.tmp")
    with zipfile.ZipFile(tmp_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, sort_keys=True, separators=(",", ":")))
        zf.writestr("rng.json", json.dumps(rng_payload, sort_keys=True, separators=(",", ":")))
        zf.writestr("fields.npz", npz_buf.getvalue())

    tmp_path.replace(path)
    return state_hash


def load_snapshot(path: Path, terrain: TerrainData | None = None) -> WorldState:
    """Restore deterministic WorldState from a .dw_snap archive and verify state_hash."""
    with zipfile.ZipFile(path, mode="r") as zf:
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        rng_payload = json.loads(zf.read("rng.json").decode("utf-8"))
        fields_bytes = zf.read("fields.npz")

    cfg_raw = manifest["config"]
    config = WorldConfig(
        seed=int(cfg_raw["seed"]),
        mode=cfg_raw["mode"],
        grid_size=int(cfg_raw["grid_size"]),
        world_span=float(cfg_raw["world_span"]),
        shock_intensity=float(cfg_raw["shock_intensity"]),
        infinite_biomass=bool(cfg_raw["infinite_biomass"]),
    )
    resolved_terrain = terrain or generate_terrain(
        seed=config.seed,
        grid_size=config.grid_size,
        world_span=config.world_span,
    )

    with np.load(io.BytesIO(fields_bytes)) as npz:
        fields = SpatialFields(
            bio_energy=npz["bio_energy"].astype(np.float32),
            biomass=npz["biomass"].astype(np.float32),
            toxicity=npz["toxicity"].astype(np.float32),
        )

    rng = SimRNG(config.seed)
    rng.set_state(rng_payload)

    organisms = {o["organism_id"]: Organism.from_dict(o) for o in manifest["organisms"]}
    tendrils = {t["edge_id"]: Tendril.from_dict(t) for t in manifest["tendrils"]}
    nudges = [PheromoneNudge.from_dict(n) for n in manifest["nudges"]]
    scar_cooldowns = {str(k): int(v) for k, v in manifest["scar_cooldowns"].items()}
    fauna_anchors = [MicroFaunaAnchor.from_dict(f) for f in manifest.get("fauna_anchors", [])]
    seqs = manifest["seqs"]

    restored = WorldState(
        config=config,
        rng=rng,
        terrain=resolved_terrain,
        fields=fields,
        tick=int(manifest["tick"]),
        maturity_stage=int(manifest["maturity_stage"]),
        stage1_streak=int(manifest["stage1_streak"]),
        stage2_streak=int(manifest.get("stage2_streak", 0)),
        stage3_streak=int(manifest.get("stage3_streak", 0)),
        total_biomass=float(manifest["total_biomass"]),
        organisms=organisms,
        tendrils=tendrils,
        nudges=nudges,
        scar_cooldowns=scar_cooldowns,
        fauna_anchors=fauna_anchors,
        active_shock=str(manifest.get("active_shock", "")),
        disturbance=DisturbanceState.from_dict(manifest["disturbance"]) if "disturbance" in manifest else DisturbanceState(),
        next_org_seq=int(seqs["org"]),
        next_edge_seq=int(seqs["edge"]),
        next_batch_seq=int(seqs["batch"]),
        next_nudge_seq=int(seqs["nudge"]),
    )

    actual_hash = restored.compute_state_hash()
    expected_hash = str(manifest["state_hash"])
    if actual_hash != expected_hash:
        raise ValueError(f"Snapshot integrity mismatch: expected {expected_hash}, got {actual_hash}")
    return restored
