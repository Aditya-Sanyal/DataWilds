"""Deterministic Disturbance Director scheduling 5 abyssal reef crises and precursor windows."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from .models import WorldState

SHOCK_ORDER: tuple[str, ...] = (
    "silent_drift",
    "noise_storm",
    "geothermal_brownout",
    "burst_sync",
    "drift_mite_bloom",
)

# (precursor_ticks, active_ticks)
SHOCK_SPECS: dict[str, tuple[int, int]] = {
    "geothermal_brownout": (25, 35),
    "noise_storm": (25, 30),
    "silent_drift": (30, 35),
    "burst_sync": (20, 24),
    "drift_mite_bloom": (15, 25),
}


@dataclass
class DisturbanceState:
    """Mutable deterministic Director state persisted inside WorldState & snapshots."""

    event_id: str = ""
    phase: str = "calm"  # "calm" | "precursor" | "active"
    phase_tick: int = 0
    phase_duration: int = 0
    intensity: float = 0.0
    next_event_tick: int = 120
    cycle_index: int = 0
    zone_x: float = -3.0
    zone_z: float = 1.0
    zone_radius: float = 12.0
    manual_override: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "event_id": self.event_id,
            "phase": self.phase,
            "phase_tick": int(self.phase_tick),
            "phase_duration": int(self.phase_duration),
            "intensity": float(self.intensity),
            "next_event_tick": int(self.next_event_tick),
            "cycle_index": int(self.cycle_index),
            "zone_x": float(self.zone_x),
            "zone_z": float(self.zone_z),
            "zone_radius": float(self.zone_radius),
            "manual_override": bool(self.manual_override),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DisturbanceState:
        return cls(
            event_id=str(data.get("event_id", "")),
            phase=str(data.get("phase", "calm")),
            phase_tick=int(data.get("phase_tick", 0)),
            phase_duration=int(data.get("phase_duration", 0)),
            intensity=float(data.get("intensity", 0.0)),
            next_event_tick=int(data.get("next_event_tick", 120)),
            cycle_index=int(data.get("cycle_index", 0)),
            zone_x=float(data.get("zone_x", -3.0)),
            zone_z=float(data.get("zone_z", 1.0)),
            zone_radius=float(data.get("zone_radius", 12.0)),
            manual_override=bool(data.get("manual_override", False)),
        )


def _pick_brownout_zone(state: WorldState) -> tuple[float, float]:
    """Deterministically select a localized canyon zone via state.rng."""
    alive = sorted((o for o in state.organisms.values() if o.is_alive), key=lambda o: o.organism_id)
    if alive:
        anchor = alive[int(state.rng.integers(0, len(alive)))]
        zx = float(np.clip(anchor.x + state.rng.uniform(-2.5, 2.5), -14.0, 14.0))
        zz = float(np.clip(anchor.z + state.rng.uniform(-2.5, 2.5), -14.0, 14.0))
        return zx, zz
    return float(state.rng.uniform(-10.0, 10.0)), float(state.rng.uniform(-10.0, 10.0))


def apply_shock_command(state: WorldState, shock: str, phase: str = "active") -> None:
    """Apply an explicit player/Sandbox inject_shock command deterministically."""
    d = state.disturbance
    if not shock:
        d.event_id = ""
        d.phase = "calm"
        d.phase_tick = 0
        d.phase_duration = 0
        d.intensity = 0.0
        d.manual_override = state.config.mode == "sandbox"
        d.next_event_tick = state.tick + 45
        state.active_shock = ""
        return

    if shock not in SHOCK_SPECS:
        return

    prec_ticks, act_ticks = SHOCK_SPECS[shock]
    req_phase = "precursor" if phase == "precursor" else "active"
    d.event_id = shock
    d.phase = req_phase
    d.phase_tick = 0
    d.phase_duration = prec_ticks if req_phase == "precursor" else act_ticks
    d.intensity = 0.45 if req_phase == "precursor" else 1.0
    d.manual_override = True
    if shock == "geothermal_brownout":
        d.zone_x, d.zone_z = _pick_brownout_zone(state)
    state.active_shock = shock if req_phase == "active" else ""


def _build_zone_mask(state: WorldState, interior_factor: float) -> np.ndarray:
    """Build a circular spatial regeneration multiplier mask centered at disturbance zone."""
    g = state.terrain.grid_size
    half = state.terrain.world_span * 0.5
    axis = np.linspace(-half, half, g, dtype=np.float32)
    gx, gz = np.meshgrid(axis, axis)
    dist2 = (gx - state.disturbance.zone_x) ** 2 + (gz - state.disturbance.zone_z) ** 2
    mask = np.ones((g, g), dtype=np.float32)
    mask[dist2 <= (state.disturbance.zone_radius ** 2)] = np.float32(interior_factor)
    return mask


def step_disturbance_director(
    state: WorldState,
) -> tuple[float, float, np.ndarray | None, float, list[dict[str, Any]]]:
    """Advance the Disturbance Director and return environmental forcing + alerts."""
    d = state.disturbance
    alerts: list[dict[str, Any]] = []
    tick = state.tick

    # 1. Trigger scheduled or endogenous shocks in Progression mode when calm
    if d.phase == "calm" and not d.manual_override:
        if state.config.mode == "progression" and state.config.shock_intensity > 0.0:
            # Check endogenous triggers first (toxicity + drift -> drift_mite_bloom; >=2 phase-aligned geysers -> burst_sync)
            endogenous_event = ""
            if tick >= 120:
                if any(
                    o.is_alive and o.local_toxicity > 0.45 and o.psi_score > 0.20
                    for o in state.organisms.values()
                ):
                    endogenous_event = "drift_mite_bloom"
                else:
                    geysers = [o for o in state.organisms.values() if o.is_alive and o.species_id == "batch_geyser"]
                    if len(geysers) >= 2:
                        phases = [g.burst_phase for g in geysers]
                        if max(phases) - min(phases) <= 2 and (tick >= d.next_event_tick):
                            endogenous_event = "burst_sync"

            if endogenous_event or tick >= d.next_event_tick:
                if endogenous_event:
                    ev_id = endogenous_event
                else:
                    ev_id = SHOCK_ORDER[d.cycle_index % len(SHOCK_ORDER)]
                    d.cycle_index += 1
                prec_ticks, _ = SHOCK_SPECS[ev_id]
                d.event_id = ev_id
                d.phase = "precursor"
                d.phase_tick = 0
                d.phase_duration = prec_ticks
                d.intensity = 0.25
                if ev_id == "geothermal_brownout":
                    d.zone_x, d.zone_z = _pick_brownout_zone(state)
                alerts.append(
                    {
                        "tick": tick,
                        "kind": "disturbance_precursor",
                        "severity": "info",
                        "event_id": ev_id,
                        "duration": prec_ticks,
                    }
                )

    # 2. Advance active phase timers
    if d.phase == "precursor":
        d.phase_tick += 1
        progress = float(np.clip(d.phase_tick / max(1, d.phase_duration), 0.0, 1.0))
        d.intensity = 0.25 + 0.50 * progress
        if d.phase_tick >= d.phase_duration:
            _, act_ticks = SHOCK_SPECS[d.event_id]
            d.phase = "active"
            d.phase_tick = 0
            d.phase_duration = act_ticks
            d.intensity = 1.0
            state.active_shock = d.event_id
            alerts.append(
                {
                    "tick": tick,
                    "kind": "disturbance_active",
                    "severity": "warning",
                    "event_id": d.event_id,
                    "duration": act_ticks,
                }
            )
    elif d.phase == "active":
        d.phase_tick += 1
        d.intensity = 1.0
        state.active_shock = d.event_id
        # Sandbox stays active until cleared by user; progression recovers cleanly
        if state.config.mode != "sandbox" and d.phase_tick >= d.phase_duration:
            d.event_id = ""
            d.phase = "calm"
            d.phase_tick = 0
            d.phase_duration = 0
            d.intensity = 0.0
            d.manual_override = False
            gap = int(35 / max(0.35, state.config.shock_intensity)) + int(state.rng.integers(0, 12))
            d.next_event_tick = tick + gap
            state.active_shock = ""
    else:
        state.active_shock = ""

    # 3. Translate phase + event_id into concrete ecological forcing
    scale = float(np.clip(state.config.shock_intensity, 0.0, 3.0))
    drift_level = 0.0
    noise_boost = 0.0
    brownout_mask: np.ndarray | None = None
    burst_volume_scale = 1.0

    if d.phase == "precursor":
        progress = float(np.clip(d.phase_tick / max(1, d.phase_duration), 0.0, 1.0))
        if d.event_id == "silent_drift":
            # Gradual ramp so PSI crosses >0.25 early in precursor while crown stays healthy >=15 ticks
            drift_level = (0.36 + 0.36 * progress) * min(1.5, max(0.5, scale))
        elif d.event_id == "noise_storm":
            noise_boost = (0.10 + 0.22 * progress) * scale
        elif d.event_id == "geothermal_brownout":
            brownout_mask = _build_zone_mask(state, max(0.65, 1.0 - 0.20 * progress * scale))
        elif d.event_id == "burst_sync":
            # Synchronize batch_geyser burst_phase toward aligned convergence
            target_phase = tick % 12
            for org in state.organisms.values():
                if org.is_alive and org.species_id == "batch_geyser":
                    org.burst_phase = target_phase
    elif d.phase == "active":
        if d.event_id == "silent_drift":
            drift_level = 0.90 * min(1.5, max(0.5, scale))
        elif d.event_id == "noise_storm":
            noise_boost = 0.72 * scale
        elif d.event_id == "geothermal_brownout":
            brownout_mask = _build_zone_mask(state, max(0.25, 1.0 - 0.45 * scale))
        elif d.event_id == "burst_sync":
            burst_volume_scale = 1.35 * min(1.5, max(0.6, scale))
            for org in state.organisms.values():
                if org.is_alive and org.species_id == "batch_geyser":
                    org.burst_phase = org.burst_phase % 8
        elif d.event_id == "drift_mite_bloom":
            drift_level = 0.42 * min(1.4, max(0.5, scale))

    return drift_level, noise_boost, brownout_mask, burst_volume_scale, alerts
