"""Typed PyArrow schemas for DATA WILDS Parquet event tables."""

from __future__ import annotations

from typing import Any

import pyarrow as pa

ORGANISM_TICKS_SCHEMA = pa.schema(
    [
        pa.field("tick", pa.int32()),
        pa.field("organism_id", pa.string()),
        pa.field("species_id", pa.string()),
        pa.field("role", pa.string()),
        pa.field("x", pa.float32()),
        pa.field("z", pa.float32()),
        pa.field("health", pa.float32()),
        pa.field("bio_energy_draw", pa.float32()),
        pa.field("efficiency", pa.float32()),
        pa.field("buffer_fill", pa.float32()),
        pa.field("local_toxicity", pa.float32()),
        pa.field("psi_score", pa.float32()),
        pa.field("mean", pa.float32()),
        pa.field("std", pa.float32()),
        pa.field("hist_8", pa.list_(pa.float32(), 8)),
    ]
)

TENDRIL_FLOWS_SCHEMA = pa.schema(
    [
        pa.field("tick", pa.int32()),
        pa.field("edge_id", pa.string()),
        pa.field("src_id", pa.string()),
        pa.field("dst_id", pa.string()),
        pa.field("schema_signature", pa.string()),
        pa.field("lineage_path", pa.string()),
        pa.field("record_volume", pa.float32()),
        pa.field("age_latency", pa.float32()),
        pa.field("backpressure", pa.float32()),
        pa.field("thickness", pa.float32()),
        pa.field("null_rate", pa.float32()),
        pa.field("duplicate_rate", pa.float32()),
        pa.field("corruption_rate", pa.float32()),
        pa.field("is_overflow", pa.bool_()),
    ]
)

INTERVENTIONS_SCHEMA = pa.schema(
    [
        pa.field("tick", pa.int32()),
        pa.field("seq", pa.int32()),
        pa.field("action_type", pa.string()),
        pa.field("target_id", pa.string()),
        pa.field("x", pa.float32()),
        pa.field("z", pa.float32()),
        pa.field("params_json", pa.string()),
    ]
)

REEF_SUMMARY_SCHEMA = pa.schema(
    [
        pa.field("tick", pa.int32()),
        pa.field("maturity_stage", pa.int8()),
        pa.field("apex_vitality", pa.float32()),
        pa.field("total_biomass", pa.float32()),
        pa.field("mean_toxicity", pa.float32()),
        pa.field("active_organisms", pa.int32()),
        pa.field("active_tendrils", pa.int32()),
        pa.field("active_shock", pa.string()),
        pa.field("rng_checksum", pa.string()),
    ]
)

TABLE_SCHEMAS: dict[str, pa.Schema] = {
    "organism_ticks": ORGANISM_TICKS_SCHEMA,
    "tendril_flows": TENDRIL_FLOWS_SCHEMA,
    "interventions": INTERVENTIONS_SCHEMA,
    "reef_summary": REEF_SUMMARY_SCHEMA,
}


def rows_to_arrow_table(table_name: str, rows: list[dict[str, Any]]) -> pa.Table:
    """Convert typed row dictionaries into a schema-validated PyArrow Table."""
    schema = TABLE_SCHEMAS[table_name]
    if not rows:
        return schema.empty_table()
    return pa.Table.from_pylist(rows, schema=schema)
