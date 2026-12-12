"""Pydantic v2 request and response schemas for DATA WILDS REST endpoints."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class CreateRunRequest(BaseModel):
    name: str = Field(default="Genesis Reef", min_length=1, max_length=80)
    mode: Literal["progression", "sandbox"] = "progression"
    seed: int = Field(default=42, ge=0, le=2_147_483_647)
    shock_intensity: float = Field(default=1.0, ge=0.0, le=3.0)
    infinite_biomass: bool = False
    bootstrap_starter_reef: bool = True


class RunSummary(BaseModel):
    run_id: str
    name: str
    mode: Literal["progression", "sandbox"]
    seed: int
    parent_run_id: str | None = None
    fork_tick: int | None = None
    current_tick: int
    maturity_stage: int
    status: str
    created_at: str
    updated_at: str


class ControlRequest(BaseModel):
    command: Literal["play", "pause", "step", "set_speed"]
    speed: Literal[1, 2, 5] | None = None


class ControlResponse(BaseModel):
    run_id: str
    status: Literal["active", "paused"]
    speed: Literal[1, 2, 5]
    current_tick: int


class InterventionRequest(BaseModel):
    action_type: Literal["seed_organism", "uproot", "snip_tendril", "place_nudge", "inject_shock"]
    species_id: str | None = None
    target_id: str | None = None
    x: float | None = Field(default=None, ge=-20.0, le=20.0)
    z: float | None = Field(default=None, ge=-20.0, le=20.0)
    params: dict[str, Any] = Field(default_factory=dict)


class InterventionQueuedResponse(BaseModel):
    run_id: str
    queued_for_tick: int
    seq: int
    action_type: str


class SnapshotRequest(BaseModel):
    kind: Literal["manual", "auto", "pre_fork"] = "manual"


class SnapshotInfo(BaseModel):
    snapshot_id: str
    run_id: str
    tick: int
    kind: str
    state_hash: str
    created_at: str


class ForkRequest(BaseModel):
    snapshot_id: str | None = None
    name: str = Field(default="Counterfactual Fork", min_length=1, max_length=80)


class ForkResponse(BaseModel):
    run: RunSummary
    keyframe: dict[str, Any]


class SpeciesInfo(BaseModel):
    species_id: str
    name: str
    role: str
    unlock_stage: int
    biomass_cost: float
    energy_demand: float
    base_throughput: float
    buffer_capacity: float
    retention_ttl: int
    clean_efficiency: float
    default_schema: str
