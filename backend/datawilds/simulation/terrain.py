"""Seeded 64x64 seabed heightfield, slopes, and geothermal seam generator."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .rng import SimRNG


@dataclass(frozen=True)
class TerrainData:
    """Immutable seabed topography and static geothermal seams.

    Array indexing convention everywhere: ``arr[gz, gx]`` where ``gz`` maps
    along world Z (rows) and ``gx`` maps along world X (columns).
    """

    seed: int
    grid_size: int
    world_span: float
    height: np.ndarray      # (G, G) float32 in [0.0, 1.0]
    grad_x: np.ndarray      # (G, G) float32 dH/dx (in grid-cell units)
    grad_z: np.ndarray      # (G, G) float32 dH/dz (in grid-cell units)
    energy_max: np.ndarray  # (G, G) float32 geothermal seam capacity in [0.15, 1.0]

    def world_to_grid(self, x: float, z: float) -> tuple[int, int]:
        """Convert world (x, z) coordinates to clamped (gx, gz) grid indices."""
        half = self.world_span * 0.5
        nx = (x + half) / self.world_span
        nz = (z + half) / self.world_span
        gx = int(np.clip(round(nx * (self.grid_size - 1)), 0, self.grid_size - 1))
        gz = int(np.clip(round(nz * (self.grid_size - 1)), 0, self.grid_size - 1))
        return gx, gz

    def grid_to_world(self, gx: int, gz: int) -> tuple[float, float]:
        """Convert (gx, gz) grid indices to world (x, z) coordinates."""
        half = self.world_span * 0.5
        x = (gx / (self.grid_size - 1)) * self.world_span - half
        z = (gz / (self.grid_size - 1)) * self.world_span - half
        return float(x), float(z)

    def sample_height(self, x: float, z: float) -> float:
        """Bilinearly interpolate seabed height at arbitrary world (x, z)."""
        half = self.world_span * 0.5
        fx = float(np.clip((x + half) / self.world_span * (self.grid_size - 1), 0.0, self.grid_size - 1.0))
        fz = float(np.clip((z + half) / self.world_span * (self.grid_size - 1), 0.0, self.grid_size - 1.0))
        x0 = int(np.floor(fx))
        z0 = int(np.floor(fz))
        x1 = min(x0 + 1, self.grid_size - 1)
        z1 = min(z0 + 1, self.grid_size - 1)
        tx = fx - x0
        tz = fz - z0
        h00 = float(self.height[z0, x0])
        h10 = float(self.height[z0, x1])
        h01 = float(self.height[z1, x0])
        h11 = float(self.height[z1, x1])
        return (h00 * (1.0 - tx) + h10 * tx) * (1.0 - tz) + (h01 * (1.0 - tx) + h11 * tx) * tz


def generate_terrain(seed: int, grid_size: int = 64, world_span: float = 40.0) -> TerrainData:
    """Generate a deterministic sculpted seabed featuring seams, terraces, and a basin."""
    rng = SimRNG(seed + 101)
    half = world_span * 0.5
    coords = np.linspace(-half, half, grid_size, dtype=np.float32)
    xx, zz = np.meshgrid(coords, coords)  # shape (G, G): axis0=z, axis1=x

    # Multi-octave organic wave variation seeded deterministically
    p1 = rng.uniform(0.0, 2.0 * np.pi)
    p2 = rng.uniform(0.0, 2.0 * np.pi)
    p3 = rng.uniform(0.0, 2.0 * np.pi)
    noise = (
        0.07 * np.sin(0.22 * xx + p1) * np.cos(0.19 * zz + p2)
        + 0.04 * np.cos(0.41 * xx - 0.35 * zz + p3)
    )

    # 1. Western geothermal ridge (high energy, elevated slope feeding central reef)
    ridge_x = -10.5 + rng.uniform(-1.5, 1.5)
    ridge = 0.44 * np.exp(-((xx - ridge_x) ** 2 / 42.0 + (zz + 1.5) ** 2 / 140.0))

    # 2. Sheltered eastern terrace (elevated clean ground for Apex blooms & Weavers)
    terrace_x = 9.5 + rng.uniform(-1.2, 1.2)
    terrace_z = -1.5 + rng.uniform(-1.2, 1.2)
    terrace = 0.36 * np.exp(-((xx - terrace_x) ** 2 / 55.0 + (zz - terrace_z) ** 2 / 70.0))

    # 3. South-central abyssal basin bowl (storage capacity + downhill toxicity sink)
    basin_x = 1.5 + rng.uniform(-1.0, 1.0)
    basin_z = 5.5 + rng.uniform(-1.0, 1.0)
    basin = -0.34 * np.exp(-((xx - basin_x) ** 2 / 36.0 + (zz - basin_z) ** 2 / 36.0))

    raw_h = 0.42 + noise + ridge + terrace + basin
    height = np.clip(raw_h, 0.04, 0.98).astype(np.float32)

    # Central-difference slope gradients (axis 0 = Z, axis 1 = X)
    grad_z, grad_x = np.gradient(height)
    grad_x = grad_x.astype(np.float32)
    grad_z = grad_z.astype(np.float32)

    # Geothermal seam intensity: strong along the ridge + minor secondary pocket
    seam_primary = np.exp(-((xx - ridge_x) ** 2 / 32.0 + (zz + 1.5) ** 2 / 120.0))
    seam_mid = 0.45 * np.exp(-((xx + 3.0) ** 2 / 24.0 + (zz + 0.5) ** 2 / 28.0))
    energy_max = np.clip(0.18 + 0.82 * np.maximum(seam_primary, seam_mid), 0.15, 1.0).astype(np.float32)

    return TerrainData(
        seed=seed,
        grid_size=grid_size,
        world_span=world_span,
        height=height,
        grad_x=grad_x,
        grad_z=grad_z,
        energy_max=energy_max,
    )
