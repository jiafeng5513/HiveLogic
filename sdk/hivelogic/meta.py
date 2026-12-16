"""Indicator META schema validation (duck-typed scripts, formalized contract)."""

from __future__ import annotations

from typing import Any

from hivelogic.diagnostics import Diagnostics

ALLOWED_PLACEMENTS = frozenset({"overlay", "panel"})
# Accept both META aliases and TradeCanvas names; bridge maps to the right column.
ALLOWED_INPUT_KINDS = frozenset(
    {
        "int",
        "float",
        "number",
        "bool",
        "boolean",
        "string",
        "text",
        "enum",
        "choice",
        "color",
    }
)
ALLOWED_PLOT_KINDS = frozenset(
    {"line", "histogram", "dots", "step", "markers", "background", "area", "barColor"}
)
ALLOWED_MARKER_SHAPES = frozenset(
    {
        "dot",
        "triangleUp",
        "triangleDown",
        "arrowUp",
        "arrowDown",
        "square",
        "diamond",
        "cross",
        "xCross",
        "labelUp",
        "labelDown",
    }
)
ALLOWED_MARKER_POSITIONS = frozenset({"value", "aboveBar", "belowBar", "top", "bottom"})
ALLOWED_LINE_STYLES = frozenset({"solid", "dashed", "dotted"})
ALLOWED_HOOKS = frozenset({"on_param_change", "on_load", "on_unload"})
CHOICE_KINDS = frozenset({"enum", "choice"})


def _diag(message: str, file: str | None = None, line: int | None = None) -> Diagnostics:
    return Diagnostics(message=message, file=file, line=line)


def _validate_coloring_refs(
    item: dict[str, Any],
    *,
    where: str,
    script_path: str | None,
) -> Diagnostics | None:
    for field in ("paletteBy", "colorBy"):
        value = item.get(field)
        if value is None:
            continue
        if not isinstance(value, str) or not value:
            return _diag(f"{where}.{field} must be a non-empty string", script_path)
    tone = item.get("tone")
    if tone is None:
        return None
    if tone == "sign":
        return None
    if isinstance(tone, dict) and isinstance(tone.get("field"), str) and tone["field"]:
        return None
    return _diag(f"{where}.tone must be 'sign' or {{'field': ...}}", script_path)


def validate_meta(meta: dict[str, Any], *, script_path: str | None = None) -> Diagnostics | None:
    """Validate merged META. Returns Diagnostics on hard errors; None if OK."""
    if not isinstance(meta, dict):
        return _diag("META must be a dict", script_path)

    meta_id = meta.get("id")
    if meta_id is not None and not isinstance(meta_id, str):
        return _diag("META.id must be a string", script_path)
    if isinstance(meta_id, str) and not meta_id.strip():
        return _diag("META.id must be non-empty", script_path)

    name = meta.get("name")
    if name is not None and not isinstance(name, str):
        return _diag("META.name must be a string", script_path)

    placement = meta.get("placement", "overlay")
    if placement not in ALLOWED_PLACEMENTS:
        return _diag(
            f"META.placement must be one of {sorted(ALLOWED_PLACEMENTS)}, got {placement!r}",
            script_path,
        )

    lookback = meta.get("lookback")
    if lookback is not None:
        if isinstance(lookback, bool) or not isinstance(lookback, (int, float)):
            return _diag("META.lookback must be a number >= 1 when set", script_path)
        if lookback < 1:
            return _diag("META.lookback must be >= 1 when set", script_path)

    inputs = meta.get("inputs")
    if inputs is None:
        inputs = {}
    if not isinstance(inputs, dict):
        return _diag("META.inputs must be a dict", script_path)
    for key, spec in inputs.items():
        if not isinstance(key, str) or not key:
            return _diag("META.inputs keys must be non-empty strings", script_path)
        if not isinstance(spec, dict):
            return _diag(f"META.inputs[{key!r}] must be a dict", script_path)
        if "default" not in spec:
            return _diag(f"META.inputs[{key!r}] requires 'default'", script_path)
        kind = spec.get("kind")
        if kind is not None and kind not in ALLOWED_INPUT_KINDS:
            return _diag(
                f"META.inputs[{key!r}].kind must be one of {sorted(ALLOWED_INPUT_KINDS)}",
                script_path,
            )
        if kind in CHOICE_KINDS:
            options = spec.get("options")
            if not isinstance(options, (list, tuple)) or len(options) == 0:
                return _diag(
                    f"META.inputs[{key!r}] kind {kind!r} requires non-empty options",
                    script_path,
                )

    plots = meta.get("plots")
    if plots is None:
        plots = []
    if not isinstance(plots, list):
        return _diag("META.plots must be a list", script_path)
    seen_keys: set[str] = set()
    for i, plot in enumerate(plots):
        if not isinstance(plot, dict):
            return _diag(f"META.plots[{i}] must be a dict", script_path)
        key = plot.get("key")
        if not isinstance(key, str) or not key:
            return _diag(f"META.plots[{i}].key must be a non-empty string", script_path)
        if key in seen_keys:
            return _diag(f"META.plots duplicate key {key!r}", script_path)
        seen_keys.add(key)

        kind = plot.get("kind", "line")
        if kind is not None and kind not in ALLOWED_PLOT_KINDS:
            return _diag(
                f"META.plots[{i}].kind invalid {kind!r}; "
                f"allowed: {sorted(ALLOWED_PLOT_KINDS)}",
                script_path,
            )
        shape = plot.get("shape")
        if shape is not None and shape not in ALLOWED_MARKER_SHAPES:
            return _diag(
                f"META.plots[{i}].shape invalid {shape!r}; "
                f"allowed: {sorted(ALLOWED_MARKER_SHAPES)}",
                script_path,
            )
        position = plot.get("position")
        if position is not None and position not in ALLOWED_MARKER_POSITIONS:
            return _diag(
                f"META.plots[{i}].position invalid {position!r}; "
                f"allowed: {sorted(ALLOWED_MARKER_POSITIONS)}",
                script_path,
            )
        line_style = plot.get("lineStyle")
        if line_style is not None and line_style not in ALLOWED_LINE_STYLES:
            return _diag(
                f"META.plots[{i}].lineStyle invalid {line_style!r}; "
                f"allowed: {sorted(ALLOWED_LINE_STYLES)}",
                script_path,
            )
        coloring = _validate_coloring_refs(plot, where=f"META.plots[{i}]", script_path=script_path)
        if coloring is not None:
            return coloring

    fills = meta.get("fills")
    if fills is not None:
        if not isinstance(fills, list):
            return _diag("META.fills must be a list", script_path)
        for i, fill in enumerate(fills):
            if not isinstance(fill, dict):
                return _diag(f"META.fills[{i}] must be a dict", script_path)
            between = fill.get("between")
            if not isinstance(between, (list, tuple)) or len(between) != 2:
                return _diag(
                    f"META.fills[{i}].between must be a 2-item list of plot keys",
                    script_path,
                )
            for edge in between:
                if not isinstance(edge, str) or not edge:
                    return _diag(f"META.fills[{i}].between entries must be strings", script_path)
                if seen_keys and edge not in seen_keys:
                    return _diag(
                        f"META.fills[{i}].between references unknown plot key {edge!r}",
                        script_path,
                    )
            coloring = _validate_coloring_refs(
                fill, where=f"META.fills[{i}]", script_path=script_path
            )
            if coloring is not None:
                return coloring

    levels = meta.get("levels")
    if levels is not None:
        if not isinstance(levels, (list, tuple)):
            return _diag("META.levels must be a list of numbers", script_path)
        for i, level in enumerate(levels):
            if isinstance(level, bool) or not isinstance(level, (int, float)):
                return _diag(f"META.levels[{i}] must be a number", script_path)

    levels_from = meta.get("levelsFrom")
    if levels_from is not None:
        if not isinstance(levels_from, (list, tuple)):
            return _diag("META.levelsFrom must be a list of input keys", script_path)
        for i, key in enumerate(levels_from):
            if not isinstance(key, str) or not key:
                return _diag(f"META.levelsFrom[{i}] must be a non-empty string", script_path)

    level_looks = meta.get("levelLooks")
    if level_looks is not None:
        if not isinstance(level_looks, (list, tuple)):
            return _diag("META.levelLooks must be a list", script_path)
        for i, look in enumerate(level_looks):
            if not isinstance(look, dict):
                return _diag(f"META.levelLooks[{i}] must be a dict", script_path)
            price = look.get("price")
            if isinstance(price, bool) or not isinstance(price, (int, float)):
                return _diag(f"META.levelLooks[{i}].price must be a number", script_path)
            line_style = look.get("lineStyle")
            if line_style is not None and line_style not in ALLOWED_LINE_STYLES:
                return _diag(
                    f"META.levelLooks[{i}].lineStyle invalid {line_style!r}",
                    script_path,
                )

    scale = meta.get("scale")
    if scale is not None:
        if not isinstance(scale, dict):
            return _diag("META.scale must be a dict", script_path)
        for bound in ("min", "max"):
            if bound in scale and scale[bound] is not None:
                value = scale[bound]
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    return _diag(f"META.scale.{bound} must be a number", script_path)
        if "zero" in scale and scale["zero"] is not None and not isinstance(scale["zero"], bool):
            return _diag("META.scale.zero must be a bool", script_path)

    hooks = meta.get("hooks")
    if hooks is not None:
        if not isinstance(hooks, (list, tuple)):
            return _diag("META.hooks must be a list of hook names", script_path)
        for hook in hooks:
            if hook not in ALLOWED_HOOKS:
                return _diag(
                    f"META.hooks unknown name {hook!r}; allowed: {sorted(ALLOWED_HOOKS)}",
                    script_path,
                )

    return None


def validate_series_shape(
    series: dict[str, list[Any]],
    *,
    bar_count: int,
    meta: dict[str, Any],
    script_path: str | None = None,
) -> Diagnostics | None:
    """Ensure each returned series length matches bars; require META.plots keys."""
    plots = meta.get("plots") or []
    expected_keys: list[str] = []
    if isinstance(plots, list):
        for plot in plots:
            if isinstance(plot, dict) and isinstance(plot.get("key"), str):
                expected_keys.append(plot["key"])

    for key, values in series.items():
        if len(values) != bar_count:
            return _diag(
                f"series {key!r} length {len(values)} != bars length {bar_count}",
                script_path,
            )

    for key in expected_keys:
        if key not in series:
            return _diag(
                f"calculate/update missing series for META.plots key {key!r}",
                script_path,
            )

    return None
