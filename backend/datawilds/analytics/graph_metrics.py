"""NetworkX graph centrality, articulation-point fragility, and keystone detection."""

from __future__ import annotations

import time
from typing import Any

import networkx as nx

from ..simulation.models import WorldState
from ..storage.lakehouse import RunEventLake


def compute_reef_centrality(
    state: WorldState,
    lake: RunEventLake,
    tick: int | None = None,
) -> dict[str, Any]:
    """Build directed reef graph and rank organisms by betweenness, cut-vertex fragility, and consumer exposure."""
    t0 = time.perf_counter()
    resolved_tick = state.tick if tick is None else int(tick)

    g = nx.DiGraph()
    consumer_ids: set[str] = set()

    if tick is None or int(tick) == state.tick:
        for oid in sorted(state.organisms):
            org = state.organisms[oid]
            if not org.is_alive:
                continue
            g.add_node(
                oid,
                organism_id=oid,
                species_id=org.species_id,
                role=org.role,
                x=round(float(org.x), 4),
                z=round(float(org.z), 4),
                health=round(float(org.health), 4),
                psi_score=round(float(org.psi_score), 4),
            )
            if org.role == "consumer":
                consumer_ids.add(oid)

        for eid in sorted(state.tendrils):
            t = state.tendrils[eid]
            if t.src_id in g and t.dst_id in g:
                headroom = max(0.08, (1.0 - float(t.backpressure)) * max(0.25, float(t.last_volume) / 24.0))
                g.add_edge(
                    t.src_id,
                    t.dst_id,
                    edge_id=eid,
                    weight=round(1.0 / headroom, 4),
                    volume=round(float(t.last_volume), 3),
                    backpressure=round(float(t.backpressure), 4),
                )
    else:
        org_rows = lake.query_unified(
            """
            SELECT organism_id, species_id, role, x, z, health, psi_score
            FROM v_organism_ticks
            WHERE tick = ?
            """,
            [resolved_tick],
        )
        for r in org_rows:
            oid = str(r["organism_id"])
            role = str(r["role"])
            g.add_node(
                oid,
                organism_id=oid,
                species_id=str(r["species_id"]),
                role=role,
                x=round(float(r["x"]), 4),
                z=round(float(r["z"]), 4),
                health=round(float(r["health"]), 4),
                psi_score=round(float(r["psi_score"]), 4),
            )
            if role == "consumer":
                consumer_ids.add(oid)

        edge_rows = lake.query_unified(
            """
            SELECT edge_id, src_id, dst_id, record_volume, backpressure
            FROM v_tendril_flows
            WHERE tick = ?
            """,
            [resolved_tick],
        )
        for r in edge_rows:
            src_id = str(r["src_id"])
            dst_id = str(r["dst_id"])
            if src_id in g and dst_id in g:
                bp = float(r["backpressure"])
                vol = float(r["record_volume"])
                headroom = max(0.08, (1.0 - bp) * max(0.25, vol / 24.0))
                g.add_edge(
                    src_id,
                    dst_id,
                    edge_id=str(r["edge_id"]),
                    weight=round(1.0 / headroom, 4),
                    volume=round(vol, 3),
                    backpressure=round(bp, 4),
                )

    if g.number_of_nodes() == 0:
        return {
            "tick": resolved_tick,
            "query_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "keystone_id": None,
            "keystone_node": None,
            "articulation_points": [],
            "keystone_org_ids": [],
            "keystone_edge_ids": [],
            "nodes": [],
        }

    undirected = g.to_undirected()
    articulation_set = set(nx.articulation_points(undirected))

    bw_unweighted = nx.betweenness_centrality(g, normalized=True)
    bw_weighted = nx.betweenness_centrality(g, weight="weight", normalized=True)
    total_consumers = max(1, len(consumer_ids))

    nodes: list[dict[str, Any]] = []
    for oid in sorted(g.nodes):
        attrs = g.nodes[oid]
        bw = 0.5 * (float(bw_unweighted.get(oid, 0.0)) + float(bw_weighted.get(oid, 0.0)))
        in_deg = int(g.in_degree(oid))
        out_deg = int(g.out_degree(oid))
        desc = nx.descendants(g, oid)
        exposed_consumers = sum(1 for cid in consumer_ids if cid == oid or cid in desc)
        is_art = oid in articulation_set

        bridge_bonus = 0.06 if (in_deg >= 1 and out_deg >= 1 and attrs["role"] in {"transformer", "storage"}) else 0.0
        fragility = min(
            1.0,
            0.45 * bw
            + 0.30 * (1.0 if is_art else 0.0)
            + 0.25 * (exposed_consumers / total_consumers)
            + bridge_bonus,
        )

        nodes.append(
            {
                **attrs,
                "betweenness": round(bw, 4),
                "in_degree": in_deg,
                "out_degree": out_deg,
                "is_articulation_point": is_art,
                "downstream_consumers": exposed_consumers,
                "fragility_score": round(fragility, 4),
            }
        )

    nodes.sort(key=lambda item: (-item["fragility_score"], -item["betweenness"], item["organism_id"]))
    keystone_node = nodes[0]
    keystone_id = str(keystone_node["organism_id"])

    ancestors = nx.ancestors(g, keystone_id)
    descendants = nx.descendants(g, keystone_id)
    river_nodes = {keystone_id} | ancestors | descendants

    keystone_edge_ids = sorted(
        str(data["edge_id"])
        for u, v, data in g.edges(data=True)
        if u in river_nodes and v in river_nodes and (u == keystone_id or v == keystone_id or (u in ancestors and v in ancestors) or (u in descendants and v in descendants))
    )

    query_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "tick": resolved_tick,
        "query_ms": query_ms,
        "keystone_id": keystone_id,
        "keystone_node": keystone_node,
        "articulation_points": sorted(articulation_set),
        "keystone_org_ids": sorted(river_nodes),
        "keystone_edge_ids": keystone_edge_ids,
        "nodes": nodes,
    }
