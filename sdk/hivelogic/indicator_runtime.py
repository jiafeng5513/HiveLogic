"""Adapter from typed indicator calls to the chart's existing wire format."""
from __future__ import annotations

from collections.abc import Sequence
from math import isfinite
from pathlib import Path
from time import time_ns
from types import ModuleType
from typing import Any

from .authoring import Color, IndicatorBars, IndicatorContext, Market, PlotRef, Position, Shape
from .declarations import Description
from .inputs import Bool, Choice, ColorInput, Field, Float, Group, Inputs, Int, Text
from .series import Series

_KINDS = {Int: "int", Float: "float", Bool: "bool", Text: "text", Choice: "choice", ColorInput: "color"}


def preflight(desc: Description, overrides: dict | None) -> dict:
    if desc.kind != "indicator":
        raise ValueError("指标目录需要 @indicator 入口")
    params, history = desc.resolve(overrides)
    specs = {}

    def add(key: str, field: Field) -> None:
        spec: dict[str, Any] = dict(kind=_KINDS[type(field)], default=field.default, label=field.label or key)
        if field.min is not None:
            spec["min"] = field.min
        if field.max is not None:
            spec["max"] = field.max
        if field.options:
            spec["options"] = [dict(value=x, label=x) for x in field.options]
        specs[key] = spec

    for key, field in desc.fields.items():
        if isinstance(field, Group):
            for name, child in vars(field.schema).items():
                if isinstance(child, Field):
                    add(f"{key}.{name}", child)
        else:
            add(key, field)
    # The chart counts the current candle as well as the requested prior bars.
    count = history + 1
    meta = dict(id=Path(desc.script).stem, name=desc.name, inputs=specs,
                placement="overlay" if desc.overlay else "panel", lookback=count,
                confirmedBars=True)
    return dict(meta=meta, inputs=params.as_dict(), lookback=count, diagnostics=None)


class ChartOutput:
    def __init__(self, bars: IndicatorBars):
        self.bars = bars
        self.indices = {t: i for i, t in enumerate(bars.axis.times)}
        self.series: dict[str, list] = {}
        self.plots: list[dict] = []
        self.colors: list[str] = []
        self.palette: list[str] = []
        self.fills: list[dict] = []
        self.drawings: list[dict] = []
        self.refs: dict[str, PlotRef] = {}

    def align(self, values: Sequence | Series) -> list:
        if not isinstance(values, Series):
            if isinstance(values, (str, bytes)) or len(values) != len(self.bars):
                raise ValueError("列表长度必须与可见行情一致")
            return list(values)
        axis = values.axis
        if axis[:0] != self.bars.axis[:0]:
            raise ValueError("绘图序列的市场或周期不匹配")
        if axis == self.bars.axis:
            return list(values)
        result: list[Any] = [None] * len(self.bars)
        seen = set()
        for t, value in zip(axis.times, values):
            if t not in self.indices or t in seen:
                raise ValueError(f"绘图时间无法唯一定位: {t}")
            seen.add(t)
            result[self.indices[t]] = value
        return result

    def _color(self, spec: dict, color: str | Sequence[str | None] | None) -> None:
        if color is None or isinstance(color, str):
            spec["color"] = len(self.colors)
            self.colors.append(str(color or Color.BLUE))
            return
        key = f"color_{len(self.series)}"
        indices = []
        for value in self.align(color):
            if value is None:
                indices.append(None)
            elif isinstance(value, str):
                if value not in self.palette:
                    self.palette.append(str(value))
                indices.append(self.palette.index(value))
            else:
                raise TypeError("逐点颜色必须为字符串或 None")
        self.series[key] = indices
        spec["paletteBy"] = key

    def _plot(self, kind: str, values: list, name: str, color, **attrs) -> PlotRef:
        if not name or name in self.refs:
            raise ValueError(f"图层名称为空或重复: {name}")
        if any(v is not None and (type(v) not in (int, float) or not isfinite(v)) for v in values):
            raise ValueError(f"{name}: 需要有限数值或 None")
        key = "signal" if kind == "markers" and "signal" not in self.series else f"plot_{len(self.plots)}"
        spec = dict(key=key, title=name, kind=kind, **attrs)
        self._color(spec, color)
        self.plots.append(spec)
        self.series[key] = values
        self.refs[name] = PlotRef(name)
        return self.refs[name]

    def line(self, values, name: str, *, color=None) -> PlotRef:
        return self._plot("line", self.align(values), name, color)

    def histogram(self, values, name: str, *, color=None) -> PlotRef:
        return self._plot("histogram", self.align(values), name, color)

    def marker(self, signal, name: str, *, shape: Shape = Shape.DOT,
               position: Position = Position.BELOW_BAR, color=None) -> PlotRef:
        flags = self.align(signal)
        if any(x is not None and type(x) is not bool for x in flags):
            raise TypeError("marker 需要布尔序列")
        anchors = self.bars.close
        if position in (Position.BELOW_BAR, Position.BOTTOM):
            anchors = self.bars.low
        elif position in (Position.ABOVE_BAR, Position.TOP):
            anchors = self.bars.high
        values = [price if flag else None for flag, price in zip(flags, anchors)]
        attrs = dict(shape=shape.value, position=position.value)
        if shape in (Shape.LABEL_UP, Shape.LABEL_DOWN):
            attrs["text"] = name
        return self._plot("markers", values, name, color, **attrs)

    def fill(self, upper: PlotRef, lower: PlotRef, *, color, opacity: float = 1.0) -> None:
        if not 0 <= opacity <= 1 or upper is lower:
            raise ValueError("填充需要不同边界且透明度在 [0, 1] 内")
        keys = []
        for ref in (upper, lower):
            if self.refs.get(ref.name) is not ref:
                raise ValueError("填充边界必须来自本次运行")
            layer = self.plots[list(self.refs).index(ref.name)]
            if layer["kind"] != "line":
                raise ValueError("填充需要线条边界")
            keys.append(layer["key"])
        spec = dict(between=keys, opacity=opacity)
        self._color(spec, color)
        self.fills.append(spec)


class Drawings:
    def __init__(self, items: list[dict]):
        self.items = items

    def label(self, time: int, price: float, text: str, *, color: str) -> None:
        self.items.append(dict(kind="label", at=dict(time=time, value=price), text=text,
                               style="text", textColor=color, position="above"))

    def line(self, start: int, y1: float, end: int, y2: float, *, color: str) -> None:
        self.items.append({"kind": "line", "from": dict(time=start, value=y1),
                           "to": dict(time=end, value=y2), "color": color, "extend": "none"})

    def box(self, start: int, top: float, end: int, bottom: float, *, color: str) -> None:
        self.items.append({"kind": "box", "from": dict(time=start, value=top),
                           "to": dict(time=end, value=bottom), "color": color, "fill": color})


def execute(module: ModuleType, desc: Description, info: dict, rows: list, context: dict) -> ChartOutput:
    market = Market(*(context[k] for k in ("exchange", "product", "symbol", "timeframe")),
                    timezone=context.get("timezone", "UTC"))
    bars = IndicatorBars(rows, market=market, as_of_ms=context.get("asOfMs", time_ns() // 1_000_000))
    schema = Inputs if desc.schema is Inputs else getattr(module, desc.schema.__name__)
    params = schema(info["inputs"], script=desc.script)
    output = ChartOutput(bars)
    ctx = IndicatorContext(bars, params, market, output, Drawings(output.drawings))
    if module.calculate(ctx) is not None:
        raise TypeError("calculate(ctx) 应使用 ctx.plot 或 ctx.draw 并返回 None")
    info["meta"].update(plots=output.plots, style=dict(colors=output.colors), fills=output.fills)
    return output
