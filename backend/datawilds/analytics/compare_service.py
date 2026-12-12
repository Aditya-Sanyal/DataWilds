"""Counterfactual A/B comparison across baseline and forked intervention timelines."""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any

from ..storage.lakehouse import RunEventLake

if TYPE_CHECKING:
    from ..api.run_manager import RunManager


def _query_run_trajectory(lake: RunEventLake, min_tick: int) -> dict[int, dict[str, Any]]:
    """Query reef summary + mean PSI per tick from DuckDB unified views."""
    summary_rows = lake.query_unified(
        """
        SELECT
            s.tick,
            s.apex_vitality,
            s.mean_toxicity,
            s.total_biomass,
            s.maturity_stage,
            s.active_shock,
            COALESCE(p.mean_psi, 0.0) AS mean_psi
        FROM v_reef_summary s
        LEFT JOIN (
            SELECT tick, AVG(psi_score) AS mean_psi
            FROM v_organism_ticks
            WHERE tick >= ?
            GROUP BY tick
        ) p ON p.tick = s.tick
        WHERE s.tick >= ?
        ORDER BY s.tick ASC
        """,
        [int(min_tick), int(min_tick)],
    )
    return {int(r["tick"]): r for r in summary_rows}


def compare_runs(
    base_run_id: str,
    fork_run_id: str,
    manager: RunManager,
) -> dict[str, Any]:
    """Compute aligned post-fork trajectory deltas across Base (Branch A) and Fork (Branch B)."""
    t0 = time.perf_counter()

    base_session = manager.sessions.get(base_run_id)
    fork_session = manager.sessions.get(fork_run_id)
    if base_session is None:
        raise KeyError(f"Unknown base_run_id={base_run_id!r}")
    if fork_session is None:
        raise KeyError(f"Unknown fork_run_id={fork_run_id!r}")

    base_meta = manager.metadata_repo.get_run(base_run_id) or {"name": base_run_id}
    fork_meta = manager.metadata_repo.get_run(fork_run_id) or {"name": fork_run_id}
    raw_fork_tick = fork_meta.get("fork_tick")
    fork_tick = int(raw_fork_tick) if raw_fork_tick is not None else 0

    base_map = _query_run_trajectory(base_session.lake, fork_tick)
    fork_map = _query_run_trajectory(fork_session.lake, fork_tick)
    common_ticks = sorted(set(base_map) & set(fork_map))

    aligned_series: list[dict[str, Any]] = []
    for tick in common_ticks:
        b = base_map[tick]
        f = fork_map[tick]
        b_vit = float(b["apex_vitality"])
        f_vit = float(f["apex_vitality"])
        b_tox = float(b["mean_toxicity"])
        f_tox = float(f["mean_toxicity"])
        b_psi = float(b["mean_psi"])
        f_psi = float(f["mean_psi"])
        b_bio = float(b["total_biomass"])
        f_bio = float(f["total_biomass"])

        aligned_series.append(
            {
                "tick": tick,
                "base_vitality": round(b_vit, 4),
                "fork_vitality": round(f_vit, 4),
                "delta_vitality": round(f_vit - b_vit, 4),
                "base_toxicity": round(b_tox, 4),
                "fork_toxicity": round(f_tox, 4),
                "delta_toxicity": round(f_tox - b_tox, 4),
                "base_psi": round(b_psi, 4),
                "fork_psi": round(f_psi, 4),
                "delta_psi": round(f_psi - b_psi, 4),
                "base_biomass": round(b_bio, 2),
                "fork_biomass": round(f_bio, 2),
            }
        )

    if aligned_series:
        last = aligned_series[-1]
        n = len(aligned_series)
        final_dv = float(last["delta_vitality"])
        final_dt = float(last["delta_toxicity"])
        final_dp = float(last["delta_psi"])
        mean_dv = sum(p["delta_vitality"] for p in aligned_series) / n
        mean_dt = sum(p["delta_toxicity"] for p in aligned_series) / n
        mean_dp = sum(p["delta_psi"] for p in aligned_series) / n
        latest_tick = int(last["tick"])
        composite = final_dv - final_dt * 0.8 - final_dp * 0.25
        winner = "fork" if composite > 0.015 else ("base" if composite < -0.015 else "tie")
    else:
        final_dv = final_dt = final_dp = mean_dv = mean_dt = mean_dp = 0.0
        latest_tick = fork_tick
        winner = "tie"

    query_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "base_run_id": base_run_id,
        "fork_run_id": fork_run_id,
        "base_name": str(base_meta.get("name", base_run_id)),
        "fork_name": str(fork_meta.get("name", fork_run_id)),
        "fork_tick": fork_tick,
        "summary": {
            "aligned_count": len(aligned_series),
            "latest_tick": latest_tick,
            "final_delta_vitality": round(final_dv, 4),
            "final_delta_toxicity": round(final_dt, 4),
            "final_delta_psi": round(final_dp, 4),
            "mean_delta_vitality": round(mean_dv, 4),
            "mean_delta_toxicity": round(mean_dt, 4),
            "mean_delta_psi": round(mean_dp, 4),
            "winner": winner,
        },
        "aligned_series": aligned_series,
        "query_ms": query_ms,
    }
