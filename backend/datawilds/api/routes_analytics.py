"""FastAPI endpoints for DuckDB/NetworkX Tier 1–3 analytics (Summary, EWMA, Lineage, Drift, Centrality, Compare)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from ..analytics.compare_service import compare_runs
from ..analytics.graph_metrics import compute_reef_centrality
from ..analytics.telemetry_service import (
    get_drift_radar,
    get_organism_lineage,
    get_organism_telemetry,
    get_reef_summary_series,
)
from .run_manager import RunManager

router = APIRouter()


def _manager(request: Request) -> RunManager:
    return request.app.state.run_manager


@router.get("/api/runs/{run_id}/analytics/summary")
def analytics_summary(
    run_id: str, request: Request, window: int = Query(default=200, ge=1, le=2000)
) -> dict[str, Any]:
    manager = _manager(request)
    if run_id not in manager.sessions:
        raise HTTPException(status_code=404, detail=f"Unknown run_id={run_id!r}")
    rows = get_reef_summary_series(manager.sessions[run_id].lake, window=window)
    return {"run_id": run_id, "count": len(rows), "series": rows}


@router.get("/api/runs/{run_id}/analytics/organism/{organism_id}")
def analytics_organism(
    run_id: str,
    organism_id: str,
    request: Request,
    window: int = Query(default=150, ge=1, le=2000),
) -> dict[str, Any]:
    manager = _manager(request)
    if run_id not in manager.sessions:
        raise HTTPException(status_code=404, detail=f"Unknown run_id={run_id!r}")
    data = get_organism_telemetry(manager.sessions[run_id].lake, organism_id, window=window)
    return {"run_id": run_id, **data}


@router.get("/api/runs/{run_id}/analytics/lineage/{organism_id}")
def analytics_lineage(
    run_id: str,
    organism_id: str,
    request: Request,
    tick: int | None = Query(default=None, ge=0),
) -> dict[str, Any]:
    manager = _manager(request)
    session = manager.sessions.get(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Unknown run_id={run_id!r}")
    data = get_organism_lineage(session.state, session.lake, organism_id, tick=tick)
    return {"run_id": run_id, **data}


@router.get("/api/runs/{run_id}/analytics/drift")
def analytics_drift(
    run_id: str,
    request: Request,
    threshold: float = Query(default=0.10, ge=0.0, le=5.0),
) -> dict[str, Any]:
    manager = _manager(request)
    session = manager.sessions.get(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Unknown run_id={run_id!r}")
    data = get_drift_radar(session.state, session.lake, threshold=threshold)
    return {"run_id": run_id, **data}


@router.get("/api/runs/{run_id}/analytics/centrality")
def analytics_centrality(
    run_id: str,
    request: Request,
    tick: int | None = Query(default=None, ge=0),
) -> dict[str, Any]:
    manager = _manager(request)
    session = manager.sessions.get(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Unknown run_id={run_id!r}")
    data = compute_reef_centrality(session.state, session.lake, tick=tick)
    return {"run_id": run_id, **data}


@router.get("/api/analytics/compare")
def analytics_compare(
    request: Request,
    base_run_id: str = Query(...),
    fork_run_id: str = Query(...),
) -> dict[str, Any]:
    manager = _manager(request)
    try:
        return compare_runs(base_run_id, fork_run_id, manager)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
