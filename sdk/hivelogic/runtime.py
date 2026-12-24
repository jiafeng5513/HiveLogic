"""Load workspace indicator scripts and run calculate."""

from __future__ import annotations

import importlib.util
import sys
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

from hivelogic.declarations import parse_declaration, try_describe
from hivelogic.indicator_runtime import execute, preflight
from hivelogic.diagnostics import Diagnostics
from hivelogic.meta import validate_meta, validate_series_shape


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


def _diagnostics_from_exc(exc: BaseException, script_path: str) -> Diagnostics:
    if isinstance(exc, SyntaxError):
        return Diagnostics(message=f"{type(exc).__name__}: {exc.msg}",
                           file=exc.filename or script_path, line=exc.lineno)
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


def read_meta(module: ModuleType, script_path: str) -> dict[str, Any]:
    meta = getattr(module, "META", None)
    if isinstance(meta, dict):
        out = _default_meta(script_path)
        out.update(meta)
        return out
    return _default_meta(script_path)


def merge_inputs(meta: dict[str, Any], inputs: dict[str, Any] | None = None) -> dict[str, Any]:
    """META.inputs defaults, then caller overrides (gear dialog)."""
    merged: dict[str, Any] = {}
    raw_inputs = meta.get("inputs") or {}
    if isinstance(raw_inputs, dict):
        for key, spec in raw_inputs.items():
            if isinstance(spec, dict) and "default" in spec:
                merged[key] = spec["default"]
    if inputs:
        merged.update(inputs)
    return merged


def resolve_lookback(meta: dict[str, Any], inputs: dict[str, Any] | None = None) -> int:
    """
    Bars needed before long-period series leave warm-up (TradingView-style countBack hint).

    effective = max(META.lookback?, max(int values in merged inputs))
    """
    merged = merge_inputs(meta, inputs)
    from_inputs = 0
    for value in merged.values():
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number > from_inputs:
            from_inputs = number

    declared = 0
    raw = meta.get("lookback")
    if isinstance(raw, bool):
        declared = 0
    elif isinstance(raw, (int, float)) and raw >= 1:
        declared = int(raw)

    return max(declared, from_inputs)


def run_read_meta(
    *,
    script_path: str,
    inputs: dict[str, Any] | None = None,
    force_reload: bool = True,
    prepare_legacy: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Load META without calculating; include merged inputs + effective lookback."""
    try:
        desc = try_describe(script_path)
        if desc is not None:
            return preflight(desc, inputs)
        if prepare_legacy:
            prepare_legacy(script_path)
        module = load_script(script_path, force_reload=force_reload)
    except Exception as exc:  # noqa: BLE001 — surface to client
        return {
            "meta": _default_meta(script_path),
            "inputs": inputs or {},
            "lookback": 0,
            "diagnostics": _diagnostics_from_exc(exc, script_path).to_dict(),
        }

    meta = read_meta(module, script_path)
    meta_diag = validate_meta(meta, script_path=script_path)
    if meta_diag is not None:
        return {
            "meta": meta,
            "inputs": inputs or {},
            "lookback": 0,
            "diagnostics": meta_diag.to_dict(),
        }

    merged = merge_inputs(meta, inputs)
    return {
        "meta": meta,
        "inputs": merged,
        "lookback": resolve_lookback(meta, merged),
        "diagnostics": None,
    }


def _is_envelope(result: dict[str, Any]) -> bool:
    """True when calculate used the optional series/palette/drawings envelope."""
    series = result.get("series")
    if isinstance(series, dict):
        return True
    return "palette" in result or "drawings" in result


def _coerce_series_map(
    raw: dict[str, Any], script_path: str
) -> tuple[dict[str, list[Any]] | None, Diagnostics | None]:
    series: dict[str, list[Any]] = {}
    for key, values in raw.items():
        if values is None:
            series[str(key)] = []
        elif isinstance(values, list):
            series[str(key)] = values
        else:
            try:
                series[str(key)] = list(values)
            except TypeError:
                return None, Diagnostics(
                    message=f"series '{key}' is not a sequence",
                    file=script_path,
                )
    return series, None


def _normalize_result(
    result: Any, script_path: str
) -> tuple[
    dict[str, list[Any]] | None,
    list[str] | None,
    list[Any] | None,
    Diagnostics | None,
]:
    """
    Accept legacy ``{plotKey: [...]}`` or envelope
    ``{series: {...}, palette?: [...], drawings?: [...]}``.
    """
    if not isinstance(result, dict):
        return None, None, None, Diagnostics(
            message="calculate/update must return a dict of series",
            file=script_path,
        )

    palette: list[str] | None = None
    drawings: list[Any] | None = None
    if _is_envelope(result):
        raw_series = result.get("series")
        if raw_series is None:
            raw_series = {}
        if not isinstance(raw_series, dict):
            return None, None, None, Diagnostics(
                message="envelope 'series' must be a dict of sequences",
                file=script_path,
            )
        series, diag = _coerce_series_map(raw_series, script_path)
        if diag is not None or series is None:
            return None, None, None, diag

        raw_palette = result.get("palette")
        if raw_palette is not None:
            if not isinstance(raw_palette, list) or not all(
                isinstance(c, str) for c in raw_palette
            ):
                return None, None, None, Diagnostics(
                    message="envelope 'palette' must be a list of strings",
                    file=script_path,
                )
            palette = list(raw_palette)

        raw_drawings = result.get("drawings")
        if raw_drawings is not None:
            if not isinstance(raw_drawings, list):
                return None, None, None, Diagnostics(
                    message="envelope 'drawings' must be a list",
                    file=script_path,
                )
            drawings = list(raw_drawings)

        return series, palette, drawings, None

    series, diag = _coerce_series_map(result, script_path)
    return series, None, None, diag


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
        if desc is not None:
            info = preflight(desc, inputs)
            module = load_script(script_path, force_reload=force_reload, source=source)
            output = execute(module, desc, info, bars, context or {})
            return CalculateResult(request_id, info["meta"], output.series,
                                   palette=output.palette or None, drawings=output.drawings or None)
        module = load_script(script_path, force_reload=force_reload)
    except Exception as exc:  # noqa: BLE001 — surface to client
        return CalculateResult(
            request_id=request_id,
            meta=_default_meta(script_path),
            series={},
            diagnostics=_diagnostics_from_exc(exc, script_path),
        )

    meta = read_meta(module, script_path)
    meta_diag = validate_meta(meta, script_path=script_path)
    if meta_diag is not None:
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=meta_diag,
        )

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

    merged_inputs = merge_inputs(meta, inputs)
    meta = {**meta, "lookback": resolve_lookback(meta, merged_inputs)}

    update_fn = getattr(module, "update", None)
    try:
        if (
            callable(update_fn)
            and from_index is not None
            and from_index >= 0
            and isinstance(prev_series, dict)
            and len(bars) > 0
        ):
            result = update_fn(bars, merged_inputs, prev_series, int(from_index))
        else:
            try:
                ctx = {"symbol": "UNKNOWN", "timeframe": "", "timezone": "UTC", **(context or {})}
                result = calculate(bars, merged_inputs, ctx)
            except TypeError:
                try:
                    result = calculate(bars, merged_inputs)
                except TypeError:
                    result = calculate(bars)
    except Exception as exc:  # noqa: BLE001
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=_diagnostics_from_exc(exc, script_path),
        )

    series, palette, drawings, diag = _normalize_result(result, script_path)
    if diag is not None or series is None:
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=diag,
        )

    shape_diag = validate_series_shape(
        series,
        bar_count=len(bars),
        meta=meta,
        script_path=script_path,
    )
    if shape_diag is not None:
        return CalculateResult(
            request_id=request_id,
            meta=meta,
            series={},
            diagnostics=shape_diag,
        )

    return CalculateResult(
        request_id=request_id,
        meta=meta,
        series=series,
        palette=palette,
        drawings=drawings,
    )
