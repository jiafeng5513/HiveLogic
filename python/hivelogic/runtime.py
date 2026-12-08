"""Load workspace indicator scripts and run calculate."""

from __future__ import annotations

import importlib.util
import sys
import traceback
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any


@dataclass
class Diagnostics:
    message: str
    file: str | None = None
    line: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"message": self.message, "file": self.file, "line": self.line}


@dataclass
class CalculateResult:
    request_id: str
    meta: dict[str, Any]
    series: dict[str, list[Any]]
    diagnostics: Diagnostics | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "requestId": self.request_id,
            "meta": self.meta,
            "series": self.series,
            "diagnostics": self.diagnostics.to_dict() if self.diagnostics else None,
        }


_modules: dict[str, ModuleType] = {}
_calculate_count = 0


def get_calculate_count() -> int:
    return _calculate_count


def reset_calculate_count() -> None:
    global _calculate_count
    _calculate_count = 0


def _diagnostics_from_exc(exc: BaseException, script_path: str) -> Diagnostics:
    tb = traceback.extract_tb(exc.__traceback__)
    file: str | None = script_path
    line: int | None = None
    for frame in reversed(tb):
        if frame.filename == script_path or Path(frame.filename).name == Path(script_path).name:
            file = frame.filename
            line = frame.lineno
            break
    if line is None and tb:
        file = tb[-1].filename
        line = tb[-1].lineno
    return Diagnostics(message=f"{type(exc).__name__}: {exc}", file=file, line=line)


def load_script(script_path: str, *, force_reload: bool = True) -> ModuleType:
    path = Path(script_path).resolve()
    if not path.is_file():
        raise FileNotFoundError(f"script not found: {path}")

    key = str(path)
    module_name = f"hivelogic_user_{abs(hash(key))}"

    if force_reload and key in _modules:
        prev = _modules.pop(key)
        sys.modules.pop(prev.__name__, None)

    if key in _modules and not force_reload:
        return _modules[key]

    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load script: {path}")

    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    _modules[key] = module
    return module


def _default_meta(script_path: str) -> dict[str, Any]:
    stem = Path(script_path).stem
    return {
        "id": stem,
        "name": stem,
        "placement": "overlay",
        "inputs": {},
        "plots": [],
    }


def read_meta(module: ModuleType, script_path: str) -> dict[str, Any]:
    meta = getattr(module, "META", None)
    if isinstance(meta, dict):
        out = _default_meta(script_path)
        out.update(meta)
        return out
    return _default_meta(script_path)


def run_calculate(
    *,
    request_id: str,
    script_path: str,
    bars: list[dict[str, Any]],
    inputs: dict[str, Any] | None = None,
    force_reload: bool = True,
) -> CalculateResult:
    global _calculate_count
    _calculate_count += 1

    try:
        module = load_script(script_path, force_reload=force_reload)
    except Exception as exc:  # noqa: BLE001 — surface to client
        return CalculateResult(
            request_id=request_id,
            meta=_default_meta(script_path),
            series={},
            diagnostics=_diagnostics_from_exc(exc, script_path),
        )

    meta = read_meta(module, script_path)
    calculate = getattr(module, "calculate", None)
    if not callable(calculate):
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=Diagnostics(
                message="script must define calculate(bars, inputs)",
                file=script_path,
            ),
        )

    merged_inputs: dict[str, Any] = {}
    raw_inputs = meta.get("inputs") or {}
    if isinstance(raw_inputs, dict):
        for key, spec in raw_inputs.items():
            if isinstance(spec, dict) and "default" in spec:
                merged_inputs[key] = spec["default"]
    if inputs:
        merged_inputs.update(inputs)

    try:
        result = calculate(bars, merged_inputs)
    except TypeError:
        # Allow calculate(bars) for older placeholders.
        try:
            result = calculate(bars)
        except Exception as exc:  # noqa: BLE001
            return CalculateResult(
                request_id=request_id,
                meta=meta,
                series={},
                diagnostics=_diagnostics_from_exc(exc, script_path),
            )
    except Exception as exc:  # noqa: BLE001
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=_diagnostics_from_exc(exc, script_path),
        )

    if not isinstance(result, dict):
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=Diagnostics(
                message="calculate must return a dict of series",
                file=script_path,
            ),
        )

    series: dict[str, list[Any]] = {}
    for key, values in result.items():
        if values is None:
            series[str(key)] = []
        elif isinstance(values, list):
            series[str(key)] = values
        else:
            try:
                series[str(key)] = list(values)
            except TypeError:
                return CalculateResult(
                    request_id=request_id,
                    meta=meta,
                    series={},
                    diagnostics=Diagnostics(
                        message=f"series '{key}' is not a sequence",
                        file=script_path,
                    ),
                )

    return CalculateResult(request_id=request_id, meta=meta, series=series)
