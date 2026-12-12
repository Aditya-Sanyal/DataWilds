"""DuckDB-powered telemetry, EWMA control charts, lineage attribution, and PSI drift tracking."""

from __future__ import annotations

import math
import time
from collections import deque
from typing import Any

import numpy as np

from ..simulation.models import BASELINE_HIST_8, WorldState
from ..storage.lakehouse import RunEventLake

EWMA_LAMBDA = 0.22


def _compute_ewma_series(
    values: list[float],
    alpha: float = EWMA_LAMBDA,
    sigma_floor: float = 0.025,
    clamp_unit: bool = False,
) -> tuple[list[float], list[float], list[float]]:
    """Compute EWMA smoothed series plus +/- 2.5 sigma control bounds."""
    n = len(values)
    if n == 0:
        return [], [], []
    ewma = [0.0] * n
    ucl = [0.0] * n
    lcl = [0.0] * n

    s = float(values[0])
    var_est = sigma_floor * sigma_floor
    ewma[0] = s
    ucl[0] = min(1.0, s + 2.5 * sigma_floor) if clamp_unit else s + 2.5 * sigma_floor
    lcl[0] = max(0.0, s - 2.5 * sigma_floor) if clamp_unit else max(0.0, s - 2.5 * sigma_floor)

    for i in range(1, n):
        v = float(values[i])
        err = v - s
        s = alpha * v + (1.0 - alpha) * s
        var_est = (1.0 - alpha) * var_est + alpha * (err * err)
        sigma = max(sigma_floor, math.sqrt(var_est))
        ewma[i] = round(s, 4)
        hi = s + 2.5 * sigma
        lo = s - 2.5 * sigma
        ucl[i] = round(min(1.0, hi) if clamp_unit else hi, 4)
        lcl[i] = round(max(0.0, lo), 4)

    ewma[0] = round(ewma[0], 4)
    ucl[0] = round(ucl[0], 4)
    lcl[0] = round(lcl[0], 4)
    return ewma, ucl, lcl


def _psi_status(psi_score: float) -> str:
    if psi_score >= 0.25:
        return "alert"
    if psi_score >= 0.10:
        return "watch"
    return "calm"


def get_reef_summary_series(lake: RunEventLake, window: int = 200) -> list[dict[str, Any]]:
    """Return ordered recent reef summary rows across HotArrowBuffer + Parquet."""
    return lake.query_unified(
        """
        SELECT *
        FROM (
            SELECT
                tick,
                maturity_stage,
                apex_vitality,
                total_biomass,
                mean_toxicity,
                active_organisms,
                active_tendrils,
                active_shock,
                rng_checksum
            FROM v_reef_summary
            ORDER BY tick DESC
            LIMIT ?
        ) sub
        ORDER BY tick ASC
        """,
        [int(window)],
    )


def get_organism_telemetry(
    lake: RunEventLake, organism_id: str, window: int = 150
) -> dict[str, Any]:
    """Return historical time-series with EWMA control charts and anomaly alerts."""
    series = lake.query_unified(
        """
        SELECT *
        FROM (
            SELECT
                tick,
                organism_id,
                species_id,
                role,
                health,
                bio_energy_draw,
                efficiency,
                buffer_fill,
                local_toxicity,
                psi_score,
                mean,
                std,
                hist_8
            FROM v_organism_ticks
            WHERE organism_id = ?
            ORDER BY tick DESC
            LIMIT ?
        ) sub
        ORDER BY tick ASC
        """,
        [organism_id, int(window)],
    )

    healths = [float(r["health"]) for r in series]
    psis = [float(r["psi_score"]) for r in series]
    toxs = [float(r["local_toxicity"]) for r in series]
    bufs = [float(r["buffer_fill"]) for r in series]

    ewma_h, h_ucl, h_lcl = _compute_ewma_series(healths, sigma_floor=0.03, clamp_unit=True)
    ewma_p, p_ucl, _ = _compute_ewma_series(psis, sigma_floor=0.035, clamp_unit=False)
    ewma_t, t_ucl, _ = _compute_ewma_series(toxs, sigma_floor=0.03, clamp_unit=True)
    ewma_b, b_ucl, _ = _compute_ewma_series(bufs, sigma_floor=0.04, clamp_unit=True)

    ewma_alerts: list[dict[str, Any]] = []
    for i, row in enumerate(series):
        row["ewma_health"] = ewma_h[i]
        row["health_ucl"] = h_ucl[i]
        row["health_lcl"] = h_lcl[i]
        row["ewma_psi"] = ewma_p[i]
        row["psi_ucl"] = p_ucl[i]
        row["ewma_toxicity"] = ewma_t[i]
        row["toxicity_ucl"] = t_ucl[i]
        row["ewma_buffer"] = ewma_b[i]
        row["buffer_ucl"] = b_ucl[i]

        if i >= 3:
            tick = int(row["tick"])
            if healths[i] < h_lcl[i - 1] and healths[i] < 0.72:
                ewma_alerts.append(
                    {
                        "tick": tick,
                        "metric": "health",
                        "value": round(healths[i], 4),
                        "threshold": h_lcl[i - 1],
                        "direction": "below",
                    }
                )
            if psis[i] > max(0.25, p_ucl[i - 1]):
                ewma_alerts.append(
                    {
                        "tick": tick,
                        "metric": "psi_score",
                        "value": round(psis[i], 4),
                        "threshold": round(max(0.25, p_ucl[i - 1]), 4),
                        "direction": "above",
                    }
                )
            if toxs[i] > max(0.35, t_ucl[i - 1]):
                ewma_alerts.append(
                    {
                        "tick": tick,
                        "metric": "local_toxicity",
                        "value": round(toxs[i], 4),
                        "threshold": round(max(0.35, t_ucl[i - 1]), 4),
                        "direction": "above",
                    }
                )

    latest = series[-1] if series else None
    latest_psi = float(latest["psi_score"]) if latest else 0.0
    return {
        "organism_id": organism_id,
        "count": len(series),
        "ewma_lambda": EWMA_LAMBDA,
        "drift_status": _psi_status(latest_psi),
        "ewma_alerts": ewma_alerts[-20:],
        "series": series,
        "latest": latest,
    }


def _describe_root_cause(
    psi_score: float,
    local_toxicity: float,
    schema_out: str,
    max_corr: float,
    max_bp: float,
    efficiency: float,
    health: float,
) -> str:
    if psi_score >= 0.25:
        return f"Spectral drift (PSI={psi_score:.2f})"
    if schema_out.endswith(".v2"):
        return f"Schema mutation ({schema_out})"
    if max_corr >= 0.08:
        return f"Corrupt flow / Drift Mites ({max_corr * 100:.1f}%)"
    if local_toxicity >= 0.35:
        return f"Toxic Data Swamp ({local_toxicity * 100:.1f}%)"
    if max_bp >= 0.65:
        return f"Backpressure stall ({max_bp * 100:.0f}%)"
    if efficiency < 0.65:
        return f"Bio-Energy shortfall ({efficiency * 100:.0f}%)"
    return f"Nominal health ({health * 100:.0f}%)"


def get_organism_lineage(
    state: WorldState,
    lake: RunEventLake,
    organism_id: str,
    tick: int | None = None,
) -> dict[str, Any]:
    """Reconstruct upstream DAG subgraph, cumulative latency, and root-cause attribution."""
    t0 = time.perf_counter()

    # Load from live state by default, or reconstruct exact tick from DuckDB lakehouse if older tick given
    org_records: dict[str, dict[str, Any]] = {}
    edge_records: list[dict[str, Any]] = []
    resolved_tick = state.tick if tick is None else int(tick)

    if tick is None or int(tick) == state.tick:
        for oid, o in state.organisms.items():
            org_records[oid] = {
                "organism_id": oid,
                "species_id": o.species_id,
                "role": o.role,
                "x": round(float(o.x), 4),
                "z": round(float(o.z), 4),
                "health": round(float(o.health), 4),
                "efficiency": round(float(o.efficiency), 4),
                "local_toxicity": round(float(o.local_toxicity), 4),
                "psi_score": round(float(o.psi_score), 4),
                "schema_out": o.schema_out,
            }
        for eid, t in state.tendrils.items():
            edge_records.append(
                {
                    "edge_id": eid,
                    "src_id": t.src_id,
                    "dst_id": t.dst_id,
                    "schema_signature": t.schema_signature,
                    "record_volume": round(float(t.last_volume), 3),
                    "age_latency": round(float(t.last_latency), 3),
                    "backpressure": round(float(t.backpressure), 4),
                    "null_rate": round(float(t.null_rate), 4),
                    "duplicate_rate": round(float(t.duplicate_rate), 4),
                    "corruption_rate": round(float(t.corruption_rate), 4),
                    "is_overflow": bool(t.is_overflow),
                }
            )
    else:
        org_rows = lake.query_unified(
            """
            SELECT organism_id, species_id, role, x, z, health, efficiency, local_toxicity, psi_score
            FROM v_organism_ticks
            WHERE tick = ?
            """,
            [resolved_tick],
        )
        for r in org_rows:
            oid = str(r["organism_id"])
            org_records[oid] = {
                "organism_id": oid,
                "species_id": str(r["species_id"]),
                "role": str(r["role"]),
                "x": round(float(r["x"]), 4),
                "z": round(float(r["z"]), 4),
                "health": round(float(r["health"]), 4),
                "efficiency": round(float(r["efficiency"]), 4),
                "local_toxicity": round(float(r["local_toxicity"]), 4),
                "psi_score": round(float(r["psi_score"]), 4),
                "schema_out": state.organisms[oid].schema_out if oid in state.organisms else "",
            }
        edge_rows = lake.query_unified(
            """
            SELECT edge_id, src_id, dst_id, schema_signature, record_volume, age_latency,
                   backpressure, null_rate, duplicate_rate, corruption_rate, is_overflow
            FROM v_tendril_flows
            WHERE tick = ?
            """,
            [resolved_tick],
        )
        for r in edge_rows:
            edge_records.append(
                {
                    "edge_id": str(r["edge_id"]),
                    "src_id": str(r["src_id"]),
                    "dst_id": str(r["dst_id"]),
                    "schema_signature": str(r["schema_signature"]),
                    "record_volume": round(float(r["record_volume"]), 3),
                    "age_latency": round(float(r["age_latency"]), 3),
                    "backpressure": round(float(r["backpressure"]), 4),
                    "null_rate": round(float(r["null_rate"]), 4),
                    "duplicate_rate": round(float(r["duplicate_rate"]), 4),
                    "corruption_rate": round(float(r["corruption_rate"]), 4),
                    "is_overflow": bool(r["is_overflow"]),
                }
            )

    if organism_id not in org_records:
        query_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "target_id": organism_id,
            "tick": resolved_tick,
            "nodes": [],
            "edges": [],
            "upstream_org_ids": [],
            "upstream_edge_ids": [],
            "cumulative_latency": 0.0,
            "root_cause": None,
            "query_ms": query_ms,
        }

    inbound_map: dict[str, list[dict[str, Any]]] = {}
    outbound_map: dict[str, list[dict[str, Any]]] = {}
    for e in edge_records:
        inbound_map.setdefault(e["dst_id"], []).append(e)
        outbound_map.setdefault(e["src_id"], []).append(e)

    # BFS upstream traversal tracking shortest hop distance from target organism
    hop_dist: dict[str, int] = {organism_id: 0}
    max_cum_latency: dict[str, float] = {organism_id: 0.0}
    upstream_edges: list[dict[str, Any]] = []
    seen_edges: set[str] = set()
    queue: deque[str] = deque([organism_id])

    while queue:
        curr = queue.popleft()
        curr_hops = hop_dist[curr]
        curr_lat = max_cum_latency[curr]
        for edge in sorted(inbound_map.get(curr, []), key=lambda item: item["edge_id"]):
            eid = edge["edge_id"]
            if eid not in seen_edges:
                seen_edges.add(eid)
                upstream_edges.append(edge)
            src = edge["src_id"]
            next_lat = curr_lat + float(edge["age_latency"])
            if src not in hop_dist:
                hop_dist[src] = curr_hops + 1
                max_cum_latency[src] = next_lat
                queue.append(src)
            else:
                max_cum_latency[src] = max(max_cum_latency[src], next_lat)

    nodes: list[dict[str, Any]] = []
    best_root: dict[str, Any] | None = None
    best_score = -1.0

    for oid in sorted(hop_dist, key=lambda k: (-hop_dist[k], k)):
        rec = dict(org_records.get(oid, {"organism_id": oid, "species_id": "", "role": "", "x": 0.0, "z": 0.0, "health": 0.0, "efficiency": 1.0, "local_toxicity": 0.0, "psi_score": 0.0, "schema_out": ""}))
        rec["hops_from_target"] = hop_dist[oid]
        rec["cumulative_latency"] = round(max_cum_latency[oid], 2)
        out_e = [e for e in outbound_map.get(oid, []) if e["edge_id"] in seen_edges]
        max_corr = max((float(e["corruption_rate"]) for e in out_e), default=0.0)
        max_bp = max((float(e["backpressure"]) for e in out_e), default=0.0)
        nodes.append(rec)

        # Evaluate anomaly severity across upstream path (prefer upstream sources on ties)
        severity = (
            float(rec["psi_score"]) * 2.0
            + float(rec["local_toxicity"]) * 1.4
            + max_corr * 3.5
            + (1.0 - float(rec["health"])) * 0.85
            + max_bp * 0.55
            + (0.12 if rec["hops_from_target"] > 0 else 0.0)
        )
        if severity > best_score:
            best_score = severity
            best_root = {
                "organism_id": oid,
                "species_id": rec["species_id"],
                "role": rec["role"],
                "x": rec["x"],
                "z": rec["z"],
                "hops_from_target": rec["hops_from_target"],
                "psi_score": rec["psi_score"],
                "local_toxicity": rec["local_toxicity"],
                "corruption_rate": round(max_corr, 4),
                "severity_score": round(severity, 4),
                "reason": _describe_root_cause(
                    float(rec["psi_score"]),
                    float(rec["local_toxicity"]),
                    str(rec.get("schema_out", "")),
                    max_corr,
                    max_bp,
                    float(rec.get("efficiency", 1.0)),
                    float(rec["health"]),
                ),
            }

    upstream_org_ids = [n["organism_id"] for n in nodes]
    upstream_edge_ids = sorted(seen_edges)
    cum_latency = max((n["cumulative_latency"] for n in nodes), default=0.0)
    query_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "target_id": organism_id,
        "tick": resolved_tick,
        "nodes": nodes,
        "edges": sorted(upstream_edges, key=lambda e: e["edge_id"]),
        "upstream_org_ids": upstream_org_ids,
        "upstream_edge_ids": upstream_edge_ids,
        "cumulative_latency": round(float(cum_latency), 2),
        "root_cause": best_root,
        "query_ms": query_ms,
    }


def get_drift_radar(
    state: WorldState,
    lake: RunEventLake,
    threshold: float = 0.10,
) -> dict[str, Any]:
    """Rank organisms by live PSI divergence and include first Watch/Alert crossover ticks."""
    t0 = time.perf_counter()
    crossover_rows = lake.query_unified(
        """
        SELECT
            organism_id,
            MIN(CASE WHEN psi_score >= 0.10 THEN tick END) AS watch_tick,
            MIN(CASE WHEN psi_score >= 0.25 THEN tick END) AS alert_tick,
            MAX(psi_score) AS peak_psi
        FROM v_organism_ticks
        GROUP BY organism_id
        """
    )
    crossovers: dict[str, dict[str, Any]] = {
        str(r["organism_id"]): r for r in crossover_rows
    }

    baseline_arr = np.asarray(BASELINE_HIST_8, dtype=np.float64)
    counts = {"calm": 0, "watch": 0, "alert": 0}
    items: list[dict[str, Any]] = []

    for oid in sorted(state.organisms):
        org = state.organisms[oid]
        if not org.is_alive:
            continue
        psi = float(org.psi_score)
        status = _psi_status(psi)
        counts[status] += 1

        live_hist = [round(float(x), 4) for x in org.rolling_hist_8]
        base_hist = [round(float(x), 4) for x in org.baseline_hist_8]
        deltas = [round(float(l - b), 4) for l, b in zip(org.rolling_hist_8, baseline_arr)]
        c_row = crossovers.get(oid, {})

        items.append(
            {
                "organism_id": oid,
                "species_id": org.species_id,
                "role": org.role,
                "x": round(float(org.x), 4),
                "z": round(float(org.z), 4),
                "health": round(float(org.health), 4),
                "psi_score": round(psi, 4),
                "status": status,
                "above_threshold": psi >= threshold,
                "mean": round(float(org.last_mean), 4),
                "std": round(float(org.last_std), 4),
                "schema_out": org.schema_out,
                "hist_8": live_hist,
                "baseline_hist_8": base_hist,
                "bin_deltas": deltas,
                "watch_tick": int(c_row["watch_tick"]) if c_row.get("watch_tick") is not None else None,
                "alert_tick": int(c_row["alert_tick"]) if c_row.get("alert_tick") is not None else None,
                "peak_psi": round(float(c_row["peak_psi"]), 4) if c_row.get("peak_psi") is not None else round(psi, 4),
            }
        )

    items.sort(key=lambda item: (-item["psi_score"], item["organism_id"]))
    query_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "tick": state.tick,
        "threshold": float(threshold),
        "counts": counts,
        "query_ms": query_ms,
        "items": items,
    }
