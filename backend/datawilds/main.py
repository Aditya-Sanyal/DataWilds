"""FastAPI application factory and uvicorn entrypoint for DATA WILDS."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api.routes_analytics import router as analytics_router
from .api.routes_runs import router as runs_router
from .api.run_manager import RunManager

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "data"
DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]


def _resolve_cors_origins() -> list[str]:
    raw = os.environ.get("DATAWILDS_CORS_ORIGINS", "").strip()
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    return [o.strip() for o in raw.split(",") if o.strip()]


def create_app(data_dir: Path | None = None) -> FastAPI:
    env_dir = os.environ.get("DATAWILDS_DATA_DIR", "").strip()
    resolved_data_dir = (
        Path(data_dir)
        if data_dir is not None
        else (Path(env_dir) if env_dir else DEFAULT_DATA_DIR)
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        manager = RunManager(resolved_data_dir)
        app.state.run_manager = manager
        try:
            yield
        finally:
            await manager.shutdown()

    app = FastAPI(
        title="DATA WILDS API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_resolve_cors_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(runs_router)
    app.include_router(analytics_router)
    return app


app = create_app()
