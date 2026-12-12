"""Pure simulation state and event dataclasses (zero external DB/API dependencies)."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from typing import Any, Literal

from .disturbance import DisturbanceState
from .registry import FaunaType, OrganismRole
from .rng import SimRNG

BASELINE_HIST_8: tuple[float, ...] = (0.03, 0.08, 0.19, 0.20, 0.20, 0.19, 0.08, 0.03)


@dataclass
class SignalMicroBatch:
    """Structured information micro-batch carrying engineering and statistical telemetry."""

    batch_id: int
    schema_signature: str
    lineage_path: tuple[str, ...]
    record_volume: float
    created_tick: int
    null_rate: float
    duplicate_rate: float
    corruption_rate: float
    mean: float
    std: float
    hist_8: tuple[float, ...] = BASELINE_HIST_8

    def to_dict(self) -> dict[str, Any]:
        return {
            "batch_id": self.batch_id,
            "schema_signature": self.schema_signature,
            "lineage_path": list(self.lineage_path),
            "record_volume": self.record_volume,
            "created_tick": self.created_tick,
            "null_rate": self.null_rate,
            "duplicate_rate": self.duplicate_rate,
            "corruption_rate": self.corruption_rate,
            "mean": self.mean,
            "std": self.std,
            "hist_8": list(self.hist_8),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SignalMicroBatch:
        return cls(
            batch_id=int(data["batch_id"]),
            schema_signature=str(data["schema_signature"]),
            lineage_path=tuple(str(x) for x in data["lineage_path"]),
            record_volume=float(data["record_volume"]),
            created_tick=int(data["created_tick"]),
            null_rate=float(data["null_rate"]),
            duplicate_rate=float(data["duplicate_rate"]),
            corruption_rate=float(data["corruption_rate"]),
            mean=float(data["mean"]),
            std=float(data["std"]),
            hist_8=tuple(float(x) for x in data["hist_8"]),
        )


@dataclass
class Organism:
    """Anchored living reef structure producing, transforming, buffering, detoxing, or consuming."""

    organism_id: str
    species_id: str
    role: OrganismRole
    x: float
    z: float
    grid_x: int
    grid_z: int
    health: float = 0.85
    bio_energy_draw: float = 0.0
    efficiency: float = 1.0
    buffer: list[SignalMicroBatch] = field(default_factory=list)
    buffer_fill: float = 0.0
    local_toxicity: float = 0.0
    psi_score: float = 0.0
    baseline_hist_8: tuple[float, ...] = BASELINE_HIST_8
    rolling_hist_8: tuple[float, ...] = BASELINE_HIST_8
    last_mean: float = 0.5
    last_std: float = 0.21
    schema_out: str = "S_CYAN.v1"
    age_ticks: int = 0
    is_alive: bool = True
    burst_phase: int = 0
    last_join_tick: int = -1

    def to_dict(self) -> dict[str, Any]:
        return {
            "organism_id": self.organism_id,
            "species_id": self.species_id,
            "role": self.role,
            "x": self.x,
            "z": self.z,
            "grid_x": self.grid_x,
            "grid_z": self.grid_z,
            "health": self.health,
            "bio_energy_draw": self.bio_energy_draw,
            "efficiency": self.efficiency,
            "buffer": [b.to_dict() for b in self.buffer],
            "buffer_fill": self.buffer_fill,
            "local_toxicity": self.local_toxicity,
            "psi_score": self.psi_score,
            "baseline_hist_8": list(self.baseline_hist_8),
            "rolling_hist_8": list(self.rolling_hist_8),
            "last_mean": self.last_mean,
            "last_std": self.last_std,
            "schema_out": self.schema_out,
            "age_ticks": self.age_ticks,
            "is_alive": self.is_alive,
            "burst_phase": self.burst_phase,
            "last_join_tick": self.last_join_tick,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Organism:
        return cls(
            organism_id=str(data["organism_id"]),
            species_id=str(data["species_id"]),
            role=data["role"],
            x=float(data["x"]),
            z=float(data["z"]),
            grid_x=int(data["grid_x"]),
            grid_z=int(data["grid_z"]),
            health=float(data["health"]),
            bio_energy_draw=float(data["bio_energy_draw"]),
            efficiency=float(data["efficiency"]),
            buffer=[SignalMicroBatch.from_dict(b) for b in data.get("buffer", [])],
            buffer_fill=float(data["buffer_fill"]),
            local_toxicity=float(data["local_toxicity"]),
            psi_score=float(data["psi_score"]),
            baseline_hist_8=tuple(float(v) for v in data["baseline_hist_8"]),
            rolling_hist_8=tuple(float(v) for v in data["rolling_hist_8"]),
            last_mean=float(data["last_mean"]),
            last_std=float(data["last_std"]),
            schema_out=str(data["schema_out"]),
            age_ticks=int(data["age_ticks"]),
            is_alive=bool(data["is_alive"]),
            burst_phase=int(data.get("burst_phase", 0)),
            last_join_tick=int(data.get("last_join_tick", -1)),
        )


@dataclass
class Tendril:
    """Directed living vascular/mycelial link carrying SignalMicroBatches."""

    edge_id: str
    src_id: str
    dst_id: str
    thickness: float = 0.35
    capacity: float = 28.0
    last_volume: float = 0.0
    last_latency: float = 1.0
    backpressure: float = 0.0
    null_rate: float = 0.0
    duplicate_rate: float = 0.0
    corruption_rate: float = 0.0
    schema_signature: str = "S_CYAN.v1"
    lineage_path: tuple[str, ...] = ()
    is_overflow: bool = False
    idle_ticks: int = 0
    high_bp_ticks: int = 0
    age_ticks: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "edge_id": self.edge_id,
            "src_id": self.src_id,
            "dst_id": self.dst_id,
            "thickness": self.thickness,
            "capacity": self.capacity,
            "last_volume": self.last_volume,
            "last_latency": self.last_latency,
            "backpressure": self.backpressure,
            "null_rate": self.null_rate,
            "duplicate_rate": self.duplicate_rate,
            "corruption_rate": self.corruption_rate,
            "schema_signature": self.schema_signature,
            "lineage_path": list(self.lineage_path),
            "is_overflow": self.is_overflow,
            "idle_ticks": self.idle_ticks,
            "high_bp_ticks": self.high_bp_ticks,
            "age_ticks": self.age_ticks,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Tendril:
        return cls(
            edge_id=str(data["edge_id"]),
            src_id=str(data["src_id"]),
            dst_id=str(data["dst_id"]),
            thickness=float(data["thickness"]),
            capacity=float(data["capacity"]),
            last_volume=float(data["last_volume"]),
            last_latency=float(data["last_latency"]),
            backpressure=float(data["backpressure"]),
            null_rate=float(data["null_rate"]),
            duplicate_rate=float(data["duplicate_rate"]),
            corruption_rate=float(data["corruption_rate"]),
            schema_signature=str(data["schema_signature"]),
            lineage_path=tuple(str(x) for x in data.get("lineage_path", [])),
            is_overflow=bool(data["is_overflow"]),
            idle_ticks=int(data["idle_ticks"]),
            high_bp_ticks=int(data.get("high_bp_ticks", 0)),
            age_ticks=int(data["age_ticks"]),
        )


@dataclass
class PheromoneNudge:
    """Temporary player chemotaxis attractor beacon steering organic tendril growth."""

    nudge_id: str
    x: float
    z: float
    radius: float = 5.0
    remaining_ticks: int = 60
    boost: float = 1.6

    def to_dict(self) -> dict[str, Any]:
        return {
            "nudge_id": self.nudge_id,
            "x": self.x,
            "z": self.z,
            "radius": self.radius,
            "remaining_ticks": self.remaining_ticks,
            "boost": self.boost,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PheromoneNudge:
        return cls(
            nudge_id=str(data["nudge_id"]),
            x=float(data["x"]),
            z=float(data["z"]),
            radius=float(data["radius"]),
            remaining_ticks=int(data["remaining_ticks"]),
            boost=float(data["boost"]),
        )


@dataclass
class MicroFaunaAnchor:
    """Lightweight population/steering anchor for 60 FPS client-side boid micro-fauna."""

    fauna_type: FaunaType
    x: float
    z: float
    target_x: float
    target_z: float
    count: int
    intensity: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "fauna_type": self.fauna_type,
            "x": self.x,
            "z": self.z,
            "target_x": self.target_x,
            "target_z": self.target_z,
            "count": self.count,
            "intensity": self.intensity,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MicroFaunaAnchor:
        return cls(
            fauna_type=data["fauna_type"],
            x=float(data["x"]),
            z=float(data["z"]),
            target_x=float(data["target_x"]),
            target_z=float(data["target_z"]),
            count=int(data["count"]),
            intensity=float(data["intensity"]),
        )


InterventionType = Literal["seed_organism", "uproot", "snip_tendril", "place_nudge", "inject_shock"]


@dataclass
class Intervention:
    """Deterministic player command applied at a tick boundary."""

    action_type: InterventionType
    species_id: str | None = None
    target_id: str | None = None
    x: float | None = None
    z: float | None = None
    params: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class WorldConfig:
    """Immutable run configuration."""

    seed: int = 42
    mode: Literal["progression", "sandbox"] = "progression"
    grid_size: int = 64
    world_span: float = 40.0
    shock_intensity: float = 1.0
    infinite_biomass: bool = False


@dataclass
class TickEvents:
    """Structured per-tick records emitted for lakehouse ingestion and WS deltas."""

    tick: int
    organism_rows: list[dict[str, Any]]
    tendril_rows: list[dict[str, Any]]
    intervention_rows: list[dict[str, Any]]
    reef_summary: dict[str, Any]
    alerts: list[dict[str, Any]] = field(default_factory=list)
    milestones: list[dict[str, Any]] = field(default_factory=list)
    scrubbed_waste_mass: float = 0.0
    expired_waste_mass: float = 0.0
    deposited_toxicity: float = 0.0
    reclaimed_toxicity: float = 0.0
    recycled_biomass: float = 0.0


@dataclass
class WorldState:
    """Complete deterministic state of a DATA WILDS biosphere."""

    config: WorldConfig
    rng: SimRNG
    terrain: Any  # TerrainData (avoid circular import in dataclass module)
    fields: Any   # SpatialFields
    tick: int = 0
    maturity_stage: int = 0
    stage1_streak: int = 0
    stage2_streak: int = 0
    stage3_streak: int = 0
    total_biomass: float = 60.0
    organisms: dict[str, Organism] = field(default_factory=dict)
    tendrils: dict[str, Tendril] = field(default_factory=dict)
    nudges: list[PheromoneNudge] = field(default_factory=list)
    scar_cooldowns: dict[str, int] = field(default_factory=dict)
    fauna_anchors: list[MicroFaunaAnchor] = field(default_factory=list)
    active_shock: str = ""
    disturbance: DisturbanceState = field(default_factory=DisturbanceState)
    next_org_seq: int = 1
    next_edge_seq: int = 1
    next_batch_seq: int = 1
    next_nudge_seq: int = 1

    def alloc_org_id(self) -> str:
        oid = f"org_{self.next_org_seq:04d}"
        self.next_org_seq += 1
        return oid

    def alloc_edge_id(self) -> str:
        eid = f"edge_{self.next_edge_seq:04d}"
        self.next_edge_seq += 1
        return eid

    def alloc_batch_id(self) -> int:
        bid = self.next_batch_seq
        self.next_batch_seq += 1
        return bid

    def alloc_nudge_id(self) -> str:
        nid = f"nudge_{self.next_nudge_seq:04d}"
        self.next_nudge_seq += 1
        return nid

    def compute_state_hash(self) -> str:
        """Compute canonical SHA-256 digest of complete WorldState + RNG + grids."""
        payload = {
            "seed": self.config.seed,
            "mode": self.config.mode,
            "tick": self.tick,
            "maturity_stage": self.maturity_stage,
            "stage1_streak": self.stage1_streak,
            "stage2_streak": self.stage2_streak,
            "stage3_streak": self.stage3_streak,
            "total_biomass": self.total_biomass,
            "active_shock": self.active_shock,
            "disturbance": self.disturbance.to_dict(),
            "seqs": [self.next_org_seq, self.next_edge_seq, self.next_batch_seq, self.next_nudge_seq],
            "organisms": [self.organisms[k].to_dict() for k in sorted(self.organisms)],
            "tendrils": [self.tendrils[k].to_dict() for k in sorted(self.tendrils)],
            "nudges": [n.to_dict() for n in self.nudges],
            "scar_cooldowns": {k: self.scar_cooldowns[k] for k in sorted(self.scar_cooldowns)},
            "fauna_anchors": [f.to_dict() for f in self.fauna_anchors],
            "rng": self.rng.get_state(),
        }
        hasher = hashlib.sha256(
            json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
        )
        hasher.update(self.fields.bio_energy.tobytes())
        hasher.update(self.fields.biomass.tobytes())
        hasher.update(self.fields.toxicity.tobytes())
        return hasher.hexdigest()
