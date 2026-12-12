"""Organism and micro-fauna definitions for DataWilds."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

OrganismRole = Literal["producer", "transformer", "storage", "decomposer", "consumer"]
FaunaType = Literal["signal_spores", "scavenger_motes", "drift_mites"]


@dataclass(frozen=True)
class SpeciesDefinition:
    """Immutable declarative template describing an anchored reef species."""

    species_id: str
    name: str
    role: OrganismRole
    unlock_stage: int
    biomass_cost: float
    energy_demand: float
    base_throughput: float
    buffer_capacity: float
    retention_ttl: int
    clean_efficiency: float
    toxicity_radius: float
    detox_rate: float
    max_out_links: int
    sense_radius: float
    default_schema: str


SPECIES_REGISTRY: dict[str, SpeciesDefinition] = {
    # Stage 0: Starter reef
    "crystal_vent": SpeciesDefinition(
        species_id="crystal_vent",
        name="Crystal Vent",
        role="producer",
        unlock_stage=0,
        biomass_cost=12.0,
        energy_demand=1.5,
        base_throughput=18.0,
        buffer_capacity=60.0,
        retention_ttl=12,
        clean_efficiency=0.0,
        toxicity_radius=0.0,
        detox_rate=0.0,
        max_out_links=4,
        sense_radius=16.0,
        default_schema="S_CYAN.v1",
    ),
    "filter_coral": SpeciesDefinition(
        species_id="filter_coral",
        name="Filter Coral",
        role="transformer",
        unlock_stage=0,
        biomass_cost=16.0,
        energy_demand=4.0,
        base_throughput=26.0,
        buffer_capacity=90.0,
        retention_ttl=14,
        clean_efficiency=0.85,
        toxicity_radius=2.0,
        detox_rate=0.0,
        max_out_links=4,
        sense_radius=16.0,
        default_schema="S_CYAN.v1",
    ),
    "tidal_basin": SpeciesDefinition(
        species_id="tidal_basin",
        name="Tidal Pool Basin",
        role="storage",
        unlock_stage=0,
        biomass_cost=14.0,
        energy_demand=0.8,
        base_throughput=22.0,
        buffer_capacity=400.0,
        retention_ttl=18,
        clean_efficiency=0.0,
        toxicity_radius=2.5,
        detox_rate=0.0,
        max_out_links=4,
        sense_radius=16.0,
        default_schema="S_CYAN.v1",
    ),
    "detritivore_sponge": SpeciesDefinition(
        species_id="detritivore_sponge",
        name="Detritivore Sponge",
        role="decomposer",
        unlock_stage=0,
        biomass_cost=12.0,
        energy_demand=1.2,
        base_throughput=0.0,
        buffer_capacity=0.0,
        retention_ttl=0,
        clean_efficiency=0.0,
        toxicity_radius=5.5,
        detox_rate=0.14,
        max_out_links=0,
        sense_radius=8.0,
        default_schema="",
    ),
    "canopy_bloom": SpeciesDefinition(
        species_id="canopy_bloom",
        name="Canopy Bloom",
        role="consumer",
        unlock_stage=0,
        biomass_cost=20.0,
        energy_demand=1.0,
        base_throughput=20.0,
        buffer_capacity=60.0,
        retention_ttl=10,
        clean_efficiency=0.0,
        toxicity_radius=0.0,
        detox_rate=0.0,
        max_out_links=0,
        sense_radius=14.0,
        default_schema="S_CYAN.v1",
    ),
    # Stage 1: Thriving Canopy unlocks
    "batch_geyser": SpeciesDefinition(
        species_id="batch_geyser",
        name="Batch Geyser",
        role="producer",
        unlock_stage=1,
        biomass_cost=22.0,
        energy_demand=2.5,
        base_throughput=160.0,
        buffer_capacity=200.0,
        retention_ttl=16,
        clean_efficiency=0.0,
        toxicity_radius=0.0,
        detox_rate=0.0,
        max_out_links=3,
        sense_radius=16.0,
        default_schema="S_AMBER.v1",
    ),
    "symbiotic_weaver": SpeciesDefinition(
        species_id="symbiotic_weaver",
        name="Symbiotic Weaver",
        role="transformer",
        unlock_stage=1,
        biomass_cost=28.0,
        energy_demand=5.5,
        base_throughput=30.0,
        buffer_capacity=140.0,
        retention_ttl=10,
        clean_efficiency=0.20,
        toxicity_radius=2.2,
        detox_rate=0.0,
        max_out_links=4,
        sense_radius=16.0,
        default_schema="S_JOIN_CYAN_AMBER.v1",
    ),
    "archive_trench": SpeciesDefinition(
        species_id="archive_trench",
        name="Abyssal Archive Trench",
        role="storage",
        unlock_stage=1,
        biomass_cost=26.0,
        energy_demand=1.5,
        base_throughput=32.0,
        buffer_capacity=1800.0,
        retention_ttl=90,
        clean_efficiency=0.0,
        toxicity_radius=3.0,
        detox_rate=0.0,
        max_out_links=3,
        sense_radius=16.0,
        default_schema="S_CYAN.v1",
    ),
    # Stage 2: Harmonic Biosphere unlocks
    "adaptive_polyp": SpeciesDefinition(
        species_id="adaptive_polyp",
        name="Adaptive Polyp",
        role="transformer",
        unlock_stage=2,
        biomass_cost=34.0,
        energy_demand=8.0,
        base_throughput=28.0,
        buffer_capacity=120.0,
        retention_ttl=12,
        clean_efficiency=0.35,
        toxicity_radius=2.0,
        detox_rate=0.0,
        max_out_links=3,
        sense_radius=16.0,
        default_schema="S_CYAN.v1",
    ),
    "harmonic_crown": SpeciesDefinition(
        species_id="harmonic_crown",
        name="Harmonic Lotus Crown",
        role="consumer",
        unlock_stage=2,
        biomass_cost=40.0,
        energy_demand=1.5,
        base_throughput=26.0,
        buffer_capacity=80.0,
        retention_ttl=8,
        clean_efficiency=0.0,
        toxicity_radius=0.0,
        detox_rate=0.0,
        max_out_links=0,
        sense_radius=15.0,
        default_schema="S_JOIN_CYAN_AMBER.v1",
    ),
}


FAUNA_REGISTRY: dict[FaunaType, dict[str, str | int]] = {
    "signal_spores": {
        "name": "Signal Spores",
        "unlock_stage": 0,
        "role": "Orbital affinity booster around thriving structures",
    },
    "scavenger_motes": {
        "name": "Scavenger Motes",
        "unlock_stage": 0,
        "role": "Detritivore agents grazing local seabed Toxicity",
    },
    "drift_mites": {
        "name": "Drift Mites",
        "unlock_stage": 1,
        "role": "Parasitic corruption amplifiers around stressed/drifting nodes",
    },
}


def get_species(species_id: str) -> SpeciesDefinition:
    """Look up a species template by ID, raising KeyError on unknown IDs."""
    if species_id not in SPECIES_REGISTRY:
        raise KeyError(f"Unknown species_id: {species_id!r}")
    return SPECIES_REGISTRY[species_id]
