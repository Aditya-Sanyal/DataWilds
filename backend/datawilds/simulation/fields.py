"""Continuous 64x64 float32 spatial resource fields with conservative downhill advection."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .terrain import TerrainData


@dataclass
class SpatialFields:
    """Mutable 64x64 float32 spatial fields updated deterministically on each tick."""

    bio_energy: np.ndarray  # (G, G) float32 in [0.0, 1.0]
    biomass: np.ndarray     # (G, G) float32 in [0.0, 1.0]
    toxicity: np.ndarray    # (G, G) float32 in [0.0, 1.0]

    @classmethod
    def from_terrain(cls, terrain: TerrainData) -> SpatialFields:
        g = terrain.grid_size
        bio_energy = terrain.energy_max.copy()
        biomass = np.full((g, g), 0.35, dtype=np.float32)
        toxicity = np.zeros((g, g), dtype=np.float32)
        return cls(bio_energy=bio_energy, biomass=biomass, toxicity=toxicity)

    def copy(self) -> SpatialFields:
        return SpatialFields(
            bio_energy=self.bio_energy.copy(),
            biomass=self.biomass.copy(),
            toxicity=self.toxicity.copy(),
        )

    def sample_local_energy(self, gx: int, gz: int) -> float:
        g = self.bio_energy.shape[0]
        x0, x1 = max(0, gx - 2), min(g, gx + 3)
        z0, z1 = max(0, gz - 2), min(g, gz + 3)
        return float(np.mean(self.bio_energy[z0:z1, x0:x1]))

    def sample_local_toxicity(self, gx: int, gz: int) -> float:
        g = self.toxicity.shape[0]
        x0, x1 = max(0, gx - 1), min(g, gx + 2)
        z0, z1 = max(0, gz - 1), min(g, gz + 2)
        return float(np.mean(self.toxicity[z0:z1, x0:x1]))

    def consume_energy(self, gx: int, gz: int, demand: float) -> tuple[float, float]:
        """Draw Bio-Energy from a 5x5 local neighborhood; return (drawn, efficiency)."""
        if demand <= 0.0:
            return 0.0, 1.0
        g = self.bio_energy.shape[0]
        x0, x1 = max(0, gx - 2), min(g, gx + 3)
        z0, z1 = max(0, gz - 2), min(g, gz + 3)
        patch = self.bio_energy[z0:z1, x0:x1]
        # Scale demand gently to cell-patch budget (each cell holds [0..1], ~25 cells)
        scaled_demand = demand * 0.25
        avail = float(np.sum(patch))
        if avail <= 1e-6:
            return 0.0, 0.15
        ratio = min(1.0, avail / scaled_demand)
        efficiency = max(0.15, ratio)
        take = min(avail, scaled_demand)
        patch -= patch * (take / avail)
        np.clip(patch, 0.0, 1.0, out=patch)
        return float(take / 0.25), float(efficiency)

    def deposit_toxicity(self, gx: int, gz: int, amount: float) -> float:
        """Deposit conserved Toxicity mass into a 3x3 patch centered at (gx, gz)."""
        if amount <= 0.0:
            return 0.0
        g = self.toxicity.shape[0]
        x0, x1 = max(0, gx - 1), min(g, gx + 2)
        z0, z1 = max(0, gz - 1), min(g, gz + 2)
        patch = self.toxicity[z0:z1, x0:x1]
        # Gaussian-like weights normalized over active slice (keeps exact total sum)
        wz = z1 - z0
        wx = x1 - x0
        weights = np.ones((wz, wx), dtype=np.float32)
        cz = gz - z0
        cx = gx - x0
        weights[cz, cx] = 2.5
        weights /= float(np.sum(weights))

        before = float(np.sum(patch))
        patch += weights * np.float32(amount)
        np.clip(patch, 0.0, 1.0, out=patch)
        after = float(np.sum(patch))
        return max(0.0, after - before)

    def consume_toxicity_recycle_biomass(
        self, gx: int, gz: int, radius_cells: int, max_rate: float
    ) -> tuple[float, float]:
        """Remove local Toxicity inside radius and return (tox_removed, biomass_gained)."""
        if max_rate <= 0.0:
            return 0.0, 0.0
        g = self.toxicity.shape[0]
        x0, x1 = max(0, gx - radius_cells), min(g, gx + radius_cells + 1)
        z0, z1 = max(0, gz - radius_cells), min(g, gz + radius_cells + 1)
        tox_patch = self.toxicity[z0:z1, x0:x1]
        avail = float(np.sum(tox_patch))
        if avail <= 1e-6:
            return 0.0, 0.0
        removed = min(avail, max_rate)
        tox_patch -= tox_patch * (removed / avail)
        np.clip(tox_patch, 0.0, 1.0, out=tox_patch)

        # Enrich local terrain Biomass patch slightly as waste recycles
        bio_patch = self.biomass[z0:z1, x0:x1]
        bio_patch += np.float32(removed / max(1, bio_patch.size) * 0.5)
        np.clip(bio_patch, 0.0, 1.0, out=bio_patch)

        biomass_gained = removed * 4.5
        return float(removed), float(biomass_gained)

    def step_fields(
        self, terrain: TerrainData, brownout_mask: np.ndarray | None = None
    ) -> None:
        """Advance Bio-Energy regeneration and conservative Toxicity diffusion + runoff."""
        # 1. Bio-Energy regeneration toward terrain seam capacity
        target_e = terrain.energy_max if brownout_mask is None else terrain.energy_max * brownout_mask
        self.bio_energy += np.float32(0.22) * (target_e - self.bio_energy)
        np.clip(self.bio_energy, 0.0, 1.0, out=self.bio_energy)

        # 2. Strictly conservative finite-volume Toxicity diffusion + downhill upwind advection
        tox = self.toxicity
        d_diff = np.float32(0.06)
        alpha_slope = np.float32(5.5)  # routes slope gradients (~0.02..0.05) cleanly downhill at ~0.12..0.25 cell/tick

        # Horizontal face fluxes between (z, x) and (z, x+1)
        vx = -alpha_slope * terrain.grad_x
        u_face = np.clip(np.float32(0.5) * (vx[:, :-1] + vx[:, 1:]), -0.25, 0.25)
        adv_x = np.where(u_face >= 0.0, u_face * tox[:, :-1], u_face * tox[:, 1:])
        diff_x = d_diff * (tox[:, :-1] - tox[:, 1:])
        flux_x = adv_x + diff_x

        # Vertical face fluxes between (z, x) and (z+1, x)
        vz = -alpha_slope * terrain.grad_z
        w_face = np.clip(np.float32(0.5) * (vz[:-1, :] + vz[1:, :]), -0.25, 0.25)
        adv_z = np.where(w_face >= 0.0, w_face * tox[:-1, :], w_face * tox[1:, :])
        diff_z = d_diff * (tox[:-1, :] - tox[1:, :])
        flux_z = adv_z + diff_z

        tox[:, :-1] -= flux_x
        tox[:, 1:] += flux_x
        tox[:-1, :] -= flux_z
        tox[1:, :] += flux_z

        # Very gentle ambient deep-current dilution
        tox *= np.float32(0.996)
        np.clip(tox, 0.0, 1.0, out=tox)

        # 3. Gentle ambient terrain Biomass recovery
        self.biomass += np.float32(0.004) * (np.float32(0.35) - self.biomass)
        np.clip(self.biomass, 0.0, 1.0, out=self.biomass)

    def to_rgba_uint8(self, terrain: TerrainData) -> bytes:
        """Pack (64, 64, 4) Uint8 RGBA buffer: R=Bio-Energy, G=Biomass, B=Toxicity, A=SeamMask."""
        g = terrain.grid_size
        rgba = np.empty((g, g, 4), dtype=np.uint8)
        rgba[..., 0] = np.clip(self.bio_energy * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 1] = np.clip(self.biomass * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 2] = np.clip(self.toxicity * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 3] = np.clip(terrain.energy_max * 255.0, 0, 255).astype(np.uint8)
        return rgba.tobytes()
