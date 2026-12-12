"""FastAPI REST and WebSocket endpoints for simulation runs, control, snapshots, and forks."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect

from ..simulation.registry import FAUNA_REGISTRY, SPECIES_REGISTRY
from .models import (
    ControlRequest,
    ControlResponse,
    CreateRunRequest,
    ForkRequest,
    ForkResponse,
    InterventionQueuedResponse,
    InterventionRequest,
    RunSummary,
    SnapshotInfo,
    SnapshotRequest,
    SpeciesInfo,
)
from .run_manager import RunManager

router = APIRouter()


def _manager(request: Request) -> RunManager:
    return request.app.state.run_manager


@router.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "datawilds"}


@router.get("/api/species")
def list_species() -> dict[str, Any]:
    species = [
        SpeciesInfo(
            species_id=s.species_id,
            name=s.name,
            role=s.role,
            unlock_stage=s.unlock_stage,
            biomass_cost=s.biomass_cost,
            energy_demand=s.energy_demand,
            base_throughput=s.base_throughput,
            buffer_capacity=s.buffer_capacity,
            retention_ttl=s.retention_ttl,
            clean_efficiency=s.clean_efficiency,
            default_schema=s.default_schema,
        ).model_dump()
        for s in SPECIES_REGISTRY.values()
    ]
    return {"species": species, "fauna": FAUNA_REGISTRY}


@router.post("/api/runs", response_model=RunSummary, status_code=201)
def create_run(req: CreateRunRequest, request: Request) -> RunSummary:
    return _manager(request).create_run(req)


@router.get("/api/runs", response_model=list[RunSummary])
def list_runs(request: Request) -> list[RunSummary]:
    return _manager(request).list_runs()


@router.get("/api/runs/{run_id}/keyframe")
def get_keyframe(run_id: str, request: Request) -> dict[str, Any]:
    try:
        return _manager(request).get_keyframe(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/api/runs/{run_id}/control", response_model=ControlResponse)
async def control_run(
    run_id: str, req: ControlRequest, request: Request
) -> ControlResponse:
    try:
        return await _manager(request).control(run_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/api/runs/{run_id}/interventions",
    response_model=InterventionQueuedResponse,
    status_code=202,
)
def queue_intervention(
    run_id: str, req: InterventionRequest, request: Request
) -> InterventionQueuedResponse:
    try:
        return _manager(request).queue_intervention(run_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/runs/{run_id}/snapshots", response_model=SnapshotInfo, status_code=201)
async def create_snapshot(
    run_id: str, req: SnapshotRequest, request: Request
) -> SnapshotInfo:
    try:
        return await _manager(request).save_snapshot(run_id, kind=req.kind)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/api/runs/{run_id}/snapshots", response_model=list[SnapshotInfo])
def list_snapshots(run_id: str, request: Request) -> list[SnapshotInfo]:
    return _manager(request).list_snapshots(run_id)


@router.post("/api/runs/{run_id}/fork", response_model=ForkResponse, status_code=201)
async def fork_run(run_id: str, req: ForkRequest, request: Request) -> ForkResponse:
    try:
        return await _manager(request).fork_run(run_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.websocket("/ws/runs/{run_id}")
async def run_websocket(websocket: WebSocket, run_id: str) -> None:
    manager: RunManager = websocket.app.state.run_manager
    if run_id not in manager.sessions:
        await websocket.close(code=4404, reason="Unknown run_id")
        return

    await websocket.accept()
    manager.attach_ws(run_id, websocket)
    try:
        await websocket.send_text(json.dumps(manager.get_keyframe(run_id)))
        await websocket.send_bytes(manager.get_binary_grid(run_id))

        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        manager.detach_ws(run_id, websocket)
    except Exception:
        manager.detach_ws(run_id, websocket)
