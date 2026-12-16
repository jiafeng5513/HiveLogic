"""Local FastAPI process for indicator calculate + health."""

from __future__ import annotations

import argparse
import os
from typing import Any

import uvicorn
from fastapi import FastAPI
from pydantic import BaseModel, Field

from hivelogic import __version__
from hivelogic.runtime import (
    get_calculate_count,
    reset_calculate_count,
    run_calculate,
    run_read_meta,
)

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("HIVELOGIC_PYTHON_PORT", "18765"))

app = FastAPI(title="HiveLogic Python Runtime", version=__version__)


class CalculateRequest(BaseModel):
    requestId: str
    scriptPath: str
    bars: list[dict[str, Any]] = Field(default_factory=list)
    inputs: dict[str, Any] = Field(default_factory=dict)
    forceReload: bool = True
    fromIndex: int | None = None
    prevSeries: dict[str, list[Any]] | None = None
    context: dict[str, Any] | None = None


class MetaRequest(BaseModel):
    scriptPath: str
    inputs: dict[str, Any] = Field(default_factory=dict)
    forceReload: bool = True


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "version": __version__,
        "workspace": os.environ.get("HIVELOGIC_WORKSPACE"),
        "calculateCount": get_calculate_count(),
    }


@app.get("/ping")
def ping() -> dict[str, bool]:
    return {"pong": True}


@app.get("/stats")
def stats() -> dict[str, int]:
    return {"calculateCount": get_calculate_count()}


@app.post("/stats/reset")
def stats_reset() -> dict[str, int]:
    reset_calculate_count()
    return {"calculateCount": get_calculate_count()}


@app.post("/v1/meta")
def meta(body: MetaRequest) -> dict[str, Any]:
    """Load META + effective lookback without running calculate (H1)."""
    return run_read_meta(
        script_path=body.scriptPath,
        inputs=body.inputs,
        force_reload=body.forceReload,
    )


@app.post("/v1/calculate")
def calculate(body: CalculateRequest) -> dict[str, Any]:
    result = run_calculate(
        request_id=body.requestId,
        script_path=body.scriptPath,
        bars=body.bars,
        inputs=body.inputs,
        force_reload=body.forceReload,
        from_index=body.fromIndex,
        prev_series=body.prevSeries,
        context=body.context,
    )
    payload = result.to_dict()
    payload["calculateCount"] = get_calculate_count()
    return payload


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="HiveLogic Python indicator runtime")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args(argv)
    uvicorn.run(
        "hivelogic.server:app",
        host=args.host,
        port=args.port,
        log_level="info",
        factory=False,
    )


if __name__ == "__main__":
    main()
