"""Structured SignalMicroBatch generation, transformation, buffering, and PSI math."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np

from .models import BASELINE_HIST_8, Organism, SignalMicroBatch
from .registry import SpeciesDefinition
from .rng import SimRNG

BIN_CENTERS = np.linspace(0.0625, 0.9375, 8, dtype=np.float64)
DRIFT_HIST_BIMODAL: tuple[float, ...] = (0.26, 0.20, 0.03, 0.01, 0.01, 0.03, 0.20, 0.26)
TOXICITY_MASS_SCALE = 0.025


def normalize_hist(values: tuple[float, ...] | list[float] | np.ndarray) -> tuple[float, ...]:
    """Normalize an 8-bin histogram into non-negative weights summing to 1.0."""
    arr = np.asarray(values, dtype=np.float64)
    if arr.shape != (8,):
        raise ValueError(f"Expected 8-bin histogram, got shape {arr.shape}")
    arr = np.maximum(arr, 0.0)
    total = float(np.sum(arr))
    if total <= 1e-12:
        return (0.125,) * 8
    arr /= total
    return tuple(float(x) for x in arr)


def compute_moments(hist_8: tuple[float, ...] | np.ndarray) -> tuple[float, float]:
    """Compute (mean, std) directly from the normalized 8-bin probability sketch."""
    w = np.asarray(hist_8, dtype=np.float64)
    w_sum = float(np.sum(w))
    if w_sum <= 1e-12:
        return 0.5, 0.21
    w = w / w_sum
    mean = float(np.sum(w * BIN_CENTERS))
    var = float(np.sum(w * (BIN_CENTERS - mean) ** 2))
    return mean, float(np.sqrt(max(0.0, var)))


def compute_psi(
    live_hist: tuple[float, ...] | np.ndarray,
    baseline_hist: tuple[float, ...] | np.ndarray = BASELINE_HIST_8,
    eps: float = 1e-4,
) -> float:
    """Compute Population Stability Index (PSI) between live and baseline sketches."""
    p = np.maximum(np.asarray(live_hist, dtype=np.float64), 0.0) + eps
    q = np.maximum(np.asarray(baseline_hist, dtype=np.float64), 0.0) + eps
    p /= float(np.sum(p))
    q /= float(np.sum(q))
    return float(np.sum((p - q) * np.log(p / q)))


def emit_producer_batch(
    org: Organism,
    batch_id: int,
    tick: int,
    rng: SimRNG,
    spec: SpeciesDefinition,
    drift_level: float = 0.0,
    noise_boost: float = 0.0,
) -> SignalMicroBatch | None:
    """Emit a SignalMicroBatch from a Crystal Vent or Batch Geyser."""
    if spec.species_id == "batch_geyser":
        phase = org.burst_phase
        org.burst_phase = (org.burst_phase + 1) % 12
        if phase != 0:
            return None

    # Blend baseline toward bimodal distribution during silent drift shocks
    base = np.asarray(org.baseline_hist_8, dtype=np.float64)
    drift_target = np.asarray(DRIFT_HIST_BIMODAL, dtype=np.float64)
    alpha = float(np.clip(drift_level, 0.0, 1.0))
    mixed = (1.0 - alpha) * base + alpha * drift_target

    jitter = np.array([rng.normal(0.0, 0.004) for _ in range(8)], dtype=np.float64)
    hist_8 = normalize_hist(mixed + jitter)
    mean, std = compute_moments(hist_8)

    seasonal = 1.0 + 0.12 * float(np.sin(tick * 0.15))
    volume = spec.base_throughput * org.efficiency * seasonal

    raw_schema = spec.default_schema or org.schema_out
    if drift_level > 0.75 and raw_schema.endswith(".v1"):
        schema_sig = raw_schema[:-3] + ".v2"
    else:
        schema_sig = raw_schema

    null_rate = float(np.clip(0.06 + rng.uniform(-0.015, 0.025) + noise_boost * 0.18, 0.0, 0.85))
    dup_rate = float(np.clip(0.05 + rng.uniform(-0.01, 0.02) + noise_boost * 0.08, 0.0, 0.85))
    corr_rate = float(np.clip(0.04 + rng.uniform(-0.01, 0.02) + noise_boost * 0.15, 0.0, 0.85))

    return SignalMicroBatch(
        batch_id=batch_id,
        schema_signature=schema_sig,
        lineage_path=(org.organism_id,),
        record_volume=float(volume),
        created_tick=tick,
        null_rate=null_rate,
        duplicate_rate=dup_rate,
        corruption_rate=corr_rate,
        mean=mean,
        std=std,
        hist_8=hist_8,
    )


def transform_filter_coral(
    org: Organism,
    batch: SignalMicroBatch,
    efficiency: float,
    spec: SpeciesDefinition,
) -> tuple[SignalMicroBatch, float]:
    """Scrub defects analytically and return (cleaned_batch, conserved_waste_mass)."""
    eff = float(np.clip(spec.clean_efficiency * efficiency, 0.0, 0.98))
    d_null = batch.null_rate * eff
    d_dup = batch.duplicate_rate * eff
    d_corr = batch.corruption_rate * eff
    scrubbed_waste_mass = float(batch.record_volume * (d_null + d_dup + d_corr))

    # Gently damp extreme tail bins toward adjacent inner bins
    h = np.asarray(batch.hist_8, dtype=np.float64)
    damp = 0.22 * eff
    left_move = h[0] * damp
    right_move = h[7] * damp
    h[0] -= left_move
    h[1] += left_move
    h[7] -= right_move
    h[6] += right_move
    new_hist = normalize_hist(h)
    mean, std = compute_moments(new_hist)

    cleaned = SignalMicroBatch(
        batch_id=batch.batch_id,
        schema_signature=batch.schema_signature,
        lineage_path=batch.lineage_path + (org.organism_id,),
        record_volume=float(max(0.0, batch.record_volume * (1.0 - 0.5 * d_dup))),
        created_tick=batch.created_tick,
        null_rate=float(max(0.0, batch.null_rate - d_null)),
        duplicate_rate=float(max(0.0, batch.duplicate_rate - d_dup)),
        corruption_rate=float(max(0.0, batch.corruption_rate - d_corr)),
        mean=mean,
        std=std,
        hist_8=new_hist,
    )
    return cleaned, scrubbed_waste_mass


def process_storage_basin(
    org: Organism,
    incoming: list[SignalMicroBatch],
    tick: int,
    spec: SpeciesDefinition,
) -> tuple[list[SignalMicroBatch], float, float]:
    """Buffer incoming batches, expire stale items into waste, and meter outflow."""
    for b in incoming:
        org.buffer.append(
            SignalMicroBatch(
                batch_id=b.batch_id,
                schema_signature=b.schema_signature,
                lineage_path=b.lineage_path + (org.organism_id,),
                record_volume=b.record_volume,
                created_tick=b.created_tick,
                null_rate=b.null_rate,
                duplicate_rate=b.duplicate_rate,
                corruption_rate=b.corruption_rate,
                mean=b.mean,
                std=b.std,
                hist_8=b.hist_8,
            )
        )

    expired_waste = 0.0
    retained: list[SignalMicroBatch] = []
    for b in org.buffer:
        if (tick - b.created_tick) > spec.retention_ttl:
            expired_waste += b.record_volume
        else:
            retained.append(b)

    # Enforce hard capacity limit (drop oldest surplus as waste)
    total_vol = sum(b.record_volume for b in retained)
    while total_vol > spec.buffer_capacity and retained:
        dropped = retained.pop(0)
        total_vol -= dropped.record_volume
        expired_waste += dropped.record_volume

    # Meter steady smoothed outflow (Archive Trench uses leaky-bucket smoothing across burst intervals)
    if spec.species_id == "archive_trench":
        total_retained = sum(b.record_volume for b in retained)
        out_cap = min(spec.base_throughput, max(2.5, total_retained * 0.14)) * org.efficiency
    else:
        out_cap = spec.base_throughput * org.efficiency
    emitted: list[SignalMicroBatch] = []
    next_buffer: list[SignalMicroBatch] = []
    for b in retained:
        if out_cap <= 1e-6:
            next_buffer.append(b)
            continue
        if b.record_volume <= out_cap:
            emitted.append(b)
            out_cap -= b.record_volume
        else:
            # Emit partial slice cleanly
            emitted.append(
                SignalMicroBatch(
                    batch_id=b.batch_id,
                    schema_signature=b.schema_signature,
                    lineage_path=b.lineage_path,
                    record_volume=float(out_cap),
                    created_tick=b.created_tick,
                    null_rate=b.null_rate,
                    duplicate_rate=b.duplicate_rate,
                    corruption_rate=b.corruption_rate,
                    mean=b.mean,
                    std=b.std,
                    hist_8=b.hist_8,
                )
            )
            next_buffer.append(
                SignalMicroBatch(
                    batch_id=b.batch_id,
                    schema_signature=b.schema_signature,
                    lineage_path=b.lineage_path,
                    record_volume=float(b.record_volume - out_cap),
                    created_tick=b.created_tick,
                    null_rate=b.null_rate,
                    duplicate_rate=b.duplicate_rate,
                    corruption_rate=b.corruption_rate,
                    mean=b.mean,
                    std=b.std,
                    hist_8=b.hist_8,
                )
            )
            out_cap = 0.0

    org.buffer = next_buffer
    remaining_vol = sum(b.record_volume for b in org.buffer)
    fill = float(np.clip(remaining_vol / max(1.0, spec.buffer_capacity), 0.0, 1.0))
    return emitted, float(expired_waste), fill


WEAVER_JOIN_WINDOW = 6


def _pop_pair_join(
    pool_a: list[SignalMicroBatch],
    pool_b: list[SignalMicroBatch],
    org: Organism,
    tick: int,
    spec: SpeciesDefinition,
    alloc_batch_id: Callable[[], int],
) -> tuple[list[SignalMicroBatch], float]:
    """Match buffered S_CYAN and S_AMBER streams into enriched S_JOIN_CYAN_AMBER batches."""
    emitted: list[SignalMicroBatch] = []
    scrubbed_waste = 0.0
    polish = float(np.clip(spec.clean_efficiency * org.efficiency, 0.0, 0.55))

    while pool_a and pool_b:
        a = pool_a[0]
        b = pool_b[0]
        take = min(a.record_volume, b.record_volume)
        if take <= 1e-6:
            if a.record_volume <= 1e-6:
                pool_a.pop(0)
            if b.record_volume <= 1e-6:
                pool_b.pop(0)
            continue

        # Update or consume partial volumes while preserving original created_tick
        if a.record_volume - take > 1e-5:
            pool_a[0] = SignalMicroBatch(
                batch_id=a.batch_id,
                schema_signature=a.schema_signature,
                lineage_path=a.lineage_path,
                record_volume=float(a.record_volume - take),
                created_tick=a.created_tick,
                null_rate=a.null_rate,
                duplicate_rate=a.duplicate_rate,
                corruption_rate=a.corruption_rate,
                mean=a.mean,
                std=a.std,
                hist_8=a.hist_8,
            )
        else:
            pool_a.pop(0)

        if b.record_volume - take > 1e-5:
            pool_b[0] = SignalMicroBatch(
                batch_id=b.batch_id,
                schema_signature=b.schema_signature,
                lineage_path=b.lineage_path,
                record_volume=float(b.record_volume - take),
                created_tick=b.created_tick,
                null_rate=b.null_rate,
                duplicate_rate=b.duplicate_rate,
                corruption_rate=b.corruption_rate,
                mean=b.mean,
                std=b.std,
                hist_8=b.hist_8,
            )
        else:
            pool_b.pop(0)

        raw_vol = take * 2.0
        raw_null = 0.5 * (a.null_rate + b.null_rate)
        raw_dup = 0.5 * (a.duplicate_rate + b.duplicate_rate)
        raw_corr = 0.5 * (a.corruption_rate + b.corruption_rate)
        scrubbed_waste += float(raw_vol * polish * (raw_null + raw_dup + raw_corr))

        joined_hist = normalize_hist(
            0.5 * np.asarray(a.hist_8, dtype=np.float64) + 0.5 * np.asarray(b.hist_8, dtype=np.float64)
        )
        mean, std = compute_moments(joined_hist)

        # Preserve .v2 drift marker until stabilized downstream by Adaptive Polyp
        version_suffix = ".v2" if (a.schema_signature.endswith(".v2") or b.schema_signature.endswith(".v2")) else ".v1"
        lineage = tuple(dict.fromkeys((*a.lineage_path, *b.lineage_path, org.organism_id)))

        emitted.append(
            SignalMicroBatch(
                batch_id=alloc_batch_id(),
                schema_signature=f"S_JOIN_CYAN_AMBER{version_suffix}",
                lineage_path=lineage,
                record_volume=float(raw_vol * (1.0 - 0.5 * raw_dup * polish)),
                created_tick=tick,
                null_rate=float(max(0.0, raw_null * (1.0 - polish))),
                duplicate_rate=float(max(0.0, raw_dup * (1.0 - polish))),
                corruption_rate=float(max(0.0, raw_corr * (1.0 - polish))),
                mean=mean,
                std=std,
                hist_8=joined_hist,
            )
        )
    return emitted, float(scrubbed_waste)


def transform_symbiotic_weaver(
    org: Organism,
    incoming: list[SignalMicroBatch],
    tick: int,
    spec: SpeciesDefinition,
    alloc_batch_id: Callable[[], int],
) -> tuple[list[SignalMicroBatch], float, float, float]:
    """Windowed temporal join combining S_CYAN and S_AMBER streams; unmatched expire as waste."""
    passthrough: list[SignalMicroBatch] = []
    for b in incoming:
        if b.schema_signature.startswith("S_JOIN_CYAN_AMBER"):
            passthrough.append(
                SignalMicroBatch(
                    batch_id=b.batch_id,
                    schema_signature=b.schema_signature,
                    lineage_path=b.lineage_path + (org.organism_id,),
                    record_volume=b.record_volume,
                    created_tick=b.created_tick,
                    null_rate=b.null_rate,
                    duplicate_rate=b.duplicate_rate,
                    corruption_rate=b.corruption_rate,
                    mean=b.mean,
                    std=b.std,
                    hist_8=b.hist_8,
                )
            )
        else:
            org.buffer.append(
                SignalMicroBatch(
                    batch_id=b.batch_id,
                    schema_signature=b.schema_signature,
                    lineage_path=b.lineage_path,
                    record_volume=b.record_volume,
                    created_tick=tick,  # Join arrival window starts when entering the Weaver
                    null_rate=b.null_rate,
                    duplicate_rate=b.duplicate_rate,
                    corruption_rate=b.corruption_rate,
                    mean=b.mean,
                    std=b.std,
                    hist_8=b.hist_8,
                )
            )

    expired_waste = 0.0
    retained: list[SignalMicroBatch] = []
    join_window = min(WEAVER_JOIN_WINDOW, spec.retention_ttl)
    for b in org.buffer:
        if (tick - b.created_tick) > join_window:
            expired_waste += b.record_volume
        else:
            retained.append(b)

    total_vol = sum(b.record_volume for b in retained)
    while total_vol > spec.buffer_capacity and retained:
        dropped = retained.pop(0)
        total_vol -= dropped.record_volume
        expired_waste += dropped.record_volume

    cyan_pool = [b for b in retained if b.schema_signature.startswith("S_CYAN")]
    amber_pool = [b for b in retained if b.schema_signature.startswith("S_AMBER")]
    other_pool = [b for b in retained if not (b.schema_signature.startswith("S_CYAN") or b.schema_signature.startswith("S_AMBER"))]

    if org.efficiency >= 0.20:
        joined, scrubbed_waste = _pop_pair_join(cyan_pool, amber_pool, org, tick, spec, alloc_batch_id)
    else:
        joined, scrubbed_waste = [], 0.0

    org.buffer = sorted([*cyan_pool, *amber_pool, *other_pool], key=lambda item: (item.created_tick, item.batch_id))
    remaining_vol = sum(b.record_volume for b in org.buffer)
    fill = float(np.clip(remaining_vol / max(1.0, spec.buffer_capacity), 0.0, 1.0))
    return [*joined, *passthrough], float(scrubbed_waste), float(expired_waste), fill


def transform_adaptive_polyp(
    org: Organism,
    batch: SignalMicroBatch,
    efficiency: float,
    spec: SpeciesDefinition,
) -> tuple[SignalMicroBatch, float]:
    """Transport drifted distributions back toward reef baseline and recover .v2 schema versions."""
    alpha = float(np.clip(0.68 * efficiency, 0.0, 0.82))
    live_h = np.asarray(batch.hist_8, dtype=np.float64)
    target_h = np.asarray(org.baseline_hist_8, dtype=np.float64)
    stabilized_h = normalize_hist((1.0 - alpha) * live_h + alpha * target_h)
    mean, std = compute_moments(stabilized_h)

    eff = float(np.clip(spec.clean_efficiency * efficiency, 0.0, 0.90))
    d_null = batch.null_rate * eff
    d_dup = batch.duplicate_rate * eff
    d_corr = batch.corruption_rate * eff
    scrubbed_waste = float(batch.record_volume * (d_null + d_dup + d_corr))

    schema_sig = batch.schema_signature
    if efficiency >= 0.40 and schema_sig.endswith(".v2"):
        schema_sig = schema_sig[:-3] + ".v1"

    stabilized = SignalMicroBatch(
        batch_id=batch.batch_id,
        schema_signature=schema_sig,
        lineage_path=batch.lineage_path + (org.organism_id,),
        record_volume=float(max(0.0, batch.record_volume * (1.0 - 0.5 * d_dup))),
        created_tick=batch.created_tick,
        null_rate=float(max(0.0, batch.null_rate - d_null)),
        duplicate_rate=float(max(0.0, batch.duplicate_rate - d_dup)),
        corruption_rate=float(max(0.0, batch.corruption_rate - d_corr)),
        mean=mean,
        std=std,
        hist_8=stabilized_h,
    )
    return stabilized, float(scrubbed_waste)
