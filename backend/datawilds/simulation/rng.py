"""Deterministic seeded PCG64 random number generator wrapper."""

from __future__ import annotations

import hashlib
import json
from typing import Any

import numpy as np


class SimRNG:
    """Explicitly seeded PCG64 wrapper guaranteeing reproducible simulation trajectories."""

    def __init__(self, seed: int) -> None:
        self.seed = int(seed)
        self._bitgen = np.random.PCG64(self.seed)
        self._gen = np.random.Generator(self._bitgen)

    def uniform(self, low: float = 0.0, high: float = 1.0) -> float:
        return float(self._gen.uniform(low, high))

    def normal(self, loc: float = 0.0, scale: float = 1.0) -> float:
        return float(self._gen.normal(loc, scale))

    def integers(self, low: int, high: int | None = None) -> int:
        return int(self._gen.integers(low, high))

    def dirichlet(self, alpha: np.ndarray) -> np.ndarray:
        return self._gen.dirichlet(alpha)

    def get_state(self) -> dict[str, Any]:
        """Return a JSON-serializable snapshot of the PCG64 bit-generator state."""
        raw = self._bitgen.state
        return {
            "bit_generator": raw["bit_generator"],
            "state": {
                "state": int(raw["state"]["state"]),
                "inc": int(raw["state"]["inc"]),
            },
            "has_uint32": int(raw["has_uint32"]),
            "uinteger": int(raw["uinteger"]),
        }

    def set_state(self, state: dict[str, Any]) -> None:
        """Restore exact PCG64 bit-generator state from a serialized snapshot."""
        bitgen = np.random.PCG64()
        bitgen.state = {
            "bit_generator": str(state["bit_generator"]),
            "state": {
                "state": int(state["state"]["state"]),
                "inc": int(state["state"]["inc"]),
            },
            "has_uint32": int(state["has_uint32"]),
            "uinteger": int(state["uinteger"]),
        }
        self._bitgen = bitgen
        self._gen = np.random.Generator(self._bitgen)

    def state_checksum(self) -> str:
        """Return a short deterministic hex digest of the current RNG state."""
        encoded = json.dumps(self.get_state(), sort_keys=True, separators=(",", ":")).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()[:12]
