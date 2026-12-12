"""Async run orchestration, playback loops, WebSocket fanout, and snapshot/fork handling."""

from __future__ import annotations

import asyncio
import contextlib
import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from fastapi import WebSocket

from ..simulation.engine import SimulationEngine
from ..simulation.models import Intervention, TickEvents, WorldConfig, WorldState
from ..simulation.registry import get_species
from ..storage.lakehouse import RunEventLake
from ..storage.metadata_repo import SQLiteMetadataRepo
from ..storage.snapshot_store import SnapshotStore
from .models import (
    ControlRequest,
    ControlResponse,
    CreateRunRequest,
    ForkRequest,
    ForkResponse,
    InterventionQueuedResponse,
    InterventionRequest,
    RunSummary,
    SnapshotInfo,
)
from .ws import (
    build_keyframe_message,
    build_tick_delta_message,
    pack_binary_grid_frame,
)

SPEED_HZ: dict[int, float] = {1: 2.0, 2: 4.0, 5: 10.0}


@dataclass
class RunSession:
    """Live stateful simulation session tied to its lakehouse and attached WS clients."""

    run_id: str
    state: WorldState
    lake: RunEventLake
    speed: int = 1
    status: str = "paused"
    queued_interventions: list[Intervention] = field(default_factory=list)
    websockets: set[WebSocket] = field(default_factory=set)
    step_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    play_task: asyncio.Task[None] | None = None


class RunManager:
    """Coordinates simulation sessions, lakehouse persistence, snapshots, and WS streaming."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.runs_dir = self.data_dir / "runs"
        self.runs_dir.mkdir(parents=True, exist_ok=True)
        self.engine = SimulationEngine()
        self.metadata_repo = SQLiteMetadataRepo(self.data_dir / "metadata.db")
        self.snapshot_store = SnapshotStore(self.metadata_repo, self.runs_dir)
        self.sessions: dict[str, RunSession] = {}
        self._run_seq = 1

    def _alloc_run_id(self) -> str:
        ts = int(time.time() * 1000) % 1_000_000
        rid = f"run_{self._run_seq:04d}_{ts:06d}"
        self._run_seq += 1
        return rid

    def _require_session(self, run_id: str) -> RunSession:
        session = self.sessions.get(run_id)
        if session is None:
            raise KeyError(f"Active session not found for run_id={run_id!r}")
        return session

    def create_run(self, req: CreateRunRequest) -> RunSummary:
        run_id = self._alloc_run_id()
        cfg = WorldConfig(
            seed=req.seed,
            mode=req.mode,
            shock_intensity=req.shock_intensity,
            infinite_biomass=req.infinite_biomass,
        )
        state = self.engine.create_initial_world(
            cfg, bootstrap_starter_reef=req.bootstrap_starter_reef
        )
        lake = RunEventLake(self.runs_dir / run_id, flush_interval=25)
        lake.save_terrain(state.terrain)

        meta = self.metadata_repo.create_run(
            run_id=run_id,
            name=req.name,
            mode=req.mode,
            seed=req.seed,
            config={
                "seed": req.seed,
                "mode": req.mode,
                "grid_size": cfg.grid_size,
                "world_span": cfg.world_span,
                "shock_intensity": req.shock_intensity,
                "infinite_biomass": req.infinite_biomass,
            },
            current_tick=0,
            maturity_stage=state.maturity_stage,
        )
        self.sessions[run_id] = RunSession(run_id=run_id, state=state, lake=lake)
        return RunSummary(**{k: meta[k] for k in RunSummary.model_fields})

    def list_runs(self) -> list[RunSummary]:
        return [
            RunSummary(**{k: r[k] for k in RunSummary.model_fields})
            for r in self.metadata_repo.list_runs()
        ]

    def get_keyframe(self, run_id: str) -> dict[str, Any]:
        session = self._require_session(run_id)
        return build_keyframe_message(run_id, session.state)

    def get_binary_grid(self, run_id: str) -> bytes:
        session = self._require_session(run_id)
        flags = 1 if session.state.active_shock else 0
        return pack_binary_grid_frame(
            session.state.tick, session.state.fields.to_rgba_uint8(session.state.terrain), flags=flags
        )

    def queue_intervention(
        self, run_id: str, req: InterventionRequest
    ) -> InterventionQueuedResponse:
        session = self._require_session(run_id)
        state = session.state

        if req.action_type == "seed_organism":
            if not req.species_id or req.x is None or req.z is None:
                raise ValueError("seed_organism requires species_id, x, and z")
            spec = get_species(req.species_id)
            if state.config.mode == "progression" and spec.unlock_stage > state.maturity_stage:
                raise ValueError(
                    f"Species {req.species_id!r} unlocks at Stage {spec.unlock_stage}"
                )
            if not state.config.infinite_biomass:
                pending_cost = sum(
                    get_species(a.species_id).biomass_cost
                    for a in session.queued_interventions
                    if a.action_type == "seed_organism" and a.species_id
                )
                if state.total_biomass - pending_cost < spec.biomass_cost:
                    raise ValueError(
                        f"Insufficient Biomass ({state.total_biomass:.1f}) to seed {spec.name} ({spec.biomass_cost:.1f})"
                    )
        elif req.action_type in {"uproot", "snip_tendril"} and not req.target_id:
            raise ValueError(f"{req.action_type} requires target_id")
        elif req.action_type == "place_nudge" and (req.x is None or req.z is None):
            raise ValueError("place_nudge requires x and z")

        action = Intervention(
            action_type=req.action_type,
            species_id=req.species_id,
            target_id=req.target_id,
            x=req.x,
            z=req.z,
            params=dict(req.params),
        )
        session.queued_interventions.append(action)
        seq = len(session.queued_interventions) - 1
        return InterventionQueuedResponse(
            run_id=run_id,
            queued_for_tick=state.tick + 1,
            seq=seq,
            action_type=req.action_type,
        )

    async def step_once(
        self, run_id: str, force_grid: bool = False, force_meta_sync: bool = False
    ) -> TickEvents:
        session = self._require_session(run_id)
        async with session.step_lock:
            state = session.state
            prev_tick = state.tick
            prev_org_ids = set(state.organisms)
            prev_edge_ids = set(state.tendrils)

            actions = list(session.queued_interventions)
            session.queued_interventions.clear()

            events = self.engine.step(state, actions)
            flushed = await asyncio.to_thread(session.lake.append_tick, events)

            if state.tick % 250 == 0:
                await asyncio.to_thread(self.snapshot_store.save, run_id, state, "auto")

            if flushed or force_meta_sync or state.tick % 25 == 0:
                await asyncio.to_thread(
                    self.metadata_repo.update_run_progress,
                    run_id,
                    state.tick,
                    state.maturity_stage,
                    session.status,
                )

            delta_payload = json.dumps(
                build_tick_delta_message(prev_tick, prev_org_ids, prev_edge_ids, state, events)
            )
            send_grid = force_grid or state.tick == 1 or (state.tick % 2 == 0)
            grid_bytes = (
                pack_binary_grid_frame(
                    state.tick,
                    state.fields.to_rgba_uint8(state.terrain),
                    flags=1 if state.active_shock else 0,
                )
                if send_grid
                else None
            )

        await self._broadcast(session, delta_payload, grid_bytes)
        return events

    async def _broadcast(
        self, session: RunSession, text_payload: str, binary_payload: bytes | None
    ) -> None:
        if not session.websockets:
            return
        dead: list[WebSocket] = []
        for ws in list(session.websockets):
            try:
                await ws.send_text(text_payload)
                if binary_payload is not None:
                    await ws.send_bytes(binary_payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            session.websockets.discard(ws)

    async def _play_loop(self, run_id: str) -> None:
        session = self._require_session(run_id)
        try:
            while session.status == "active":
                interval = 1.0 / SPEED_HZ.get(session.speed, 2.0)
                t0 = time.perf_counter()
                await self.step_once(run_id)
                elapsed = time.perf_counter() - t0
                await asyncio.sleep(max(0.01, interval - elapsed))
        except asyncio.CancelledError:
            raise

    async def control(self, run_id: str, req: ControlRequest) -> ControlResponse:
        session = self._require_session(run_id)
        if req.speed is not None:
            session.speed = req.speed

        if req.command == "pause":
            session.status = "paused"
            if session.play_task is not None:
                session.play_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await session.play_task
                session.play_task = None
            await asyncio.to_thread(session.lake.flush)
            await asyncio.to_thread(
                self.metadata_repo.update_run_progress,
                run_id,
                session.state.tick,
                session.state.maturity_stage,
                "paused",
            )
        elif req.command == "play":
            if session.status != "active":
                session.status = "active"
                await asyncio.to_thread(
                    self.metadata_repo.update_run_progress,
                    run_id,
                    session.state.tick,
                    session.state.maturity_stage,
                    "active",
                )
                session.play_task = asyncio.create_task(self._play_loop(run_id))
        elif req.command == "step":
            if session.status == "active":
                # Pause first for deterministic single-stepping
                await self.control(run_id, ControlRequest(command="pause"))
            await self.step_once(run_id, force_grid=True, force_meta_sync=True)
        elif req.command == "set_speed":
            pass

        return ControlResponse(
            run_id=run_id,
            status="active" if session.status == "active" else "paused",
            speed=session.speed,  # type: ignore[arg-type]
            current_tick=session.state.tick,
        )

    async def save_snapshot(self, run_id: str, kind: str = "manual") -> SnapshotInfo:
        session = self._require_session(run_id)
        async with session.step_lock:
            await asyncio.to_thread(session.lake.flush)
            meta = await asyncio.to_thread(self.snapshot_store.save, run_id, session.state, kind)
        return SnapshotInfo(**{k: meta[k] for k in SnapshotInfo.model_fields})

    def list_snapshots(self, run_id: str) -> list[SnapshotInfo]:
        return [
            SnapshotInfo(**{k: s[k] for k in SnapshotInfo.model_fields})
            for s in self.metadata_repo.list_snapshots(run_id)
        ]

    async def fork_run(self, run_id: str, req: ForkRequest) -> ForkResponse:
        parent = self._require_session(run_id)
        async with parent.step_lock:
            await asyncio.to_thread(parent.lake.flush)
            if req.snapshot_id:
                snap_meta, forked_state = await asyncio.to_thread(self.snapshot_store.load, req.snapshot_id)
            else:
                snap_meta = await asyncio.to_thread(self.snapshot_store.save, run_id, parent.state, "pre_fork")
                _, forked_state = await asyncio.to_thread(self.snapshot_store.load, snap_meta["snapshot_id"])

            fork_tick = int(snap_meta["tick"])
            child_id = self._alloc_run_id()
            child_lake = RunEventLake(self.runs_dir / child_id, flush_interval=25)
            child_lake.save_terrain(forked_state.terrain)

            child_meta = self.metadata_repo.create_run(
                run_id=child_id,
                name=req.name,
                mode=forked_state.config.mode,
                seed=forked_state.config.seed,
                config={
                    "seed": forked_state.config.seed,
                    "mode": forked_state.config.mode,
                    "grid_size": forked_state.config.grid_size,
                    "world_span": forked_state.config.world_span,
                    "shock_intensity": forked_state.config.shock_intensity,
                    "infinite_biomass": forked_state.config.infinite_biomass,
                },
                parent_run_id=run_id,
                fork_tick=fork_tick,
                current_tick=forked_state.tick,
                maturity_stage=forked_state.maturity_stage,
            )
            self.sessions[child_id] = RunSession(
                run_id=child_id, state=forked_state, lake=child_lake
            )

        summary = RunSummary(**{k: child_meta[k] for k in RunSummary.model_fields})
        keyframe = build_keyframe_message(child_id, forked_state)
        return ForkResponse(run=summary, keyframe=keyframe)

    def attach_ws(self, run_id: str, ws: WebSocket) -> None:
        self._require_session(run_id).websockets.add(ws)

    def detach_ws(self, run_id: str, ws: WebSocket) -> None:
        session = self.sessions.get(run_id)
        if session is not None:
            session.websockets.discard(ws)

    async def shutdown(self) -> None:
        for run_id, session in list(self.sessions.items()):
            session.status = "paused"
            if session.play_task is not None:
                session.play_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await session.play_task
                session.play_task = None
            session.lake.flush()
            self.metadata_repo.update_run_progress(
                run_id, session.state.tick, session.state.maturity_stage, "paused"
            )
