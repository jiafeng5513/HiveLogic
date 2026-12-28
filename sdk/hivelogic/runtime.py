"""Load workspace indicator scripts and run calculate."""

from __future__ import annotations

import importlib.util
import sys
import traceback
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

from hivelogic.declarations import parse_declaration, describe
from hivelogic.indicator_runtime import execute, preflight
from hivelogic.diagnostics import Diagnostics
from hivelogic.workspace import indicator_root


@dataclass
class CalculateResult:
    request_id: str
    meta: dict[str, Any]
    series: dict[str, list[Any]]
    diagnostics: Diagnostics | None = None
    palette: list[str] | None = None
    drawings: list[Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "requestId": self.request_id,
            "meta": self.meta,
            "series": self.series,
            "diagnostics": self.diagnostics.to_dict() if self.diagnostics else None,
        }
        if self.palette is not None:
            payload["palette"] = self.palette
        if self.drawings is not None:
            payload["drawings"] = self.drawings
        return payload


_modules: dict[str, tuple[str | None, ModuleType]] = {}
_calculate_count = 0


def get_calculate_count() -> int:
    return _calculate_count


def reset_calculate_count() -> None:
    global _calculate_count
    _calculate_count = 0


def diagnostics_from_exc(exc: BaseException, script_path: str) -> Diagnostics:
    if isinstance(exc, SyntaxError):
        return Diagnostics(message=f"{type(exc).__name__}: {exc.msg}",
                           file=exc.filename or script_path, line=exc.lineno)
    tb = traceback.extract_tb(exc.__traceback__)
    file: str | None = script_path
    line: int | None = None
    entry = Path(script_path).resolve()
    root = indicator_root(script_path)
    for frame in reversed(tb):
        filename = Path(frame.filename)
        if filename == entry or filename.is_relative_to(root / "library"):
            file = frame.filename
            line = frame.lineno
            break
    return Diagnostics(message=f"{type(exc).__name__}: {exc}", file=file, line=line)


def invalidate_scripts() -> None:
    """Drop entry points holding imported functions from an old library."""
    for _, previous in _modules.values():
        sys.modules.pop(previous.__name__, None)
    _modules.clear()


def load_script(
    script_path: str, *, force_reload: bool = True, source: str | None = None,
) -> ModuleType:
    path = Path(script_path).resolve()
    if not path.is_file():
        raise FileNotFoundError(f"script not found: {path}")

    key = str(path)
    module_name = f"hivelogic_user_{abs(hash(key))}"

    if key in _modules:
        previous_source, previous = _modules[key]
        if not force_reload and previous_source == source:
            return previous
        del _modules[key]
        sys.modules.pop(previous.__name__, None)

    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load script: {path}")

    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    # Compile the current bytes so a same-second, same-length edit cannot reuse stale pyc.
    try:
        if source is None:
            spec.loader.exec_module(module)
        else:
            exec(compile(source, str(path), "exec", dont_inherit=True), module.__dict__)
    except BaseException:
        sys.modules.pop(module_name, None)
        raise
    _modules[key] = (source, module)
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


def run_read_meta(
    *,
    script_path: str,
    inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Read declarations statically, including for diagnostics on old scripts."""
    try:
        return preflight(describe(script_path), inputs)
    except Exception as exc:  # noqa: BLE001 — surface to client
        return {
            "meta": _default_meta(script_path),
            "inputs": inputs or {},
            "lookback": 0,
            "diagnostics": diagnostics_from_exc(exc, script_path).to_dict(),
        }


def run_calculate(
    *,
    request_id: str,
    script_path: str,
    bars: list[dict[str, Any]],
    inputs: dict[str, Any] | None = None,
    force_reload: bool = True,
    from_index: int | None = None,
    prev_series: dict[str, list[Any]] | None = None,
    context: dict[str, Any] | None = None,
) -> CalculateResult:
    global _calculate_count
    _calculate_count += 1

    try:
        path = Path(script_path)
        source = path.read_text(encoding="utf-8-sig")
        desc = parse_declaration(path, source)
        info = preflight(desc, inputs)
        module = load_script(script_path, force_reload=force_reload, source=source)
        output = execute(module, desc, info, bars, context or {})
        return CalculateResult(request_id, info["meta"], output.series,
                               palette=output.palette or None, drawings=output.drawings or None)
    except Exception as exc:  # noqa: BLE001 — surface to client
        return CalculateResult(
            request_id=request_id,
            meta=_default_meta(script_path),
            series={},
            diagnostics=diagnostics_from_exc(exc, script_path),
        )
