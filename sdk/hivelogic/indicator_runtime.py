"""Adapter from typed indicator calls to the chart's existing wire format."""
from __future__ import annotations

from collections.abc import Sequence
from math import isfinite
from pathlib import Path
from time import time_ns
from types import ModuleType
from typing import Any

from .authoring import Color, IndicatorBars, IndicatorContext, Market, PlotRef, Position, Shape
from .declarations import Description, input_specs
from .inputs import Inputs
from .series import Series

def preflight(desc: Description, overrides: dict | None) -> dict:
    if desc.kind != "indicator":
        raise ValueError("指标目录需要 @indicator 入口")
    params, history = desc.resolve(overrides)
    specs = input_specs(desc)
    # The chart counts the current candle as well as the requested prior bars.
    count = history + 1
    meta = dict(id=desc.script_id or Path(desc.script).stem, name=desc.name, inputs=specs,
                placement="overlay" if desc.overlay else "panel", lookback=count,
                confirmedBars=True)
    if desc.short_name:
        meta["shortName"] = desc.short_name
    return dict(meta=meta, inputs=params.as_dict(), lookback=count, diagnostics=None)


class ChartOutput:
    def __init__(self, bars: IndicatorBars):
        self.bars = bars
        self.indices = {t: i for i, t in enumerate(bars.axis.times)}
        self.series: dict[str, list] = {}
        self.plots: list[dict] = []
        self.colors: list[str] = []
        self.palette: list[str] = []
        self._palette_index: dict[str, int] = {}
        self.fills: list[dict] = []
        self.drawings: list[dict] = []
        self.levels: list[float] = []
        self.level_looks: list[dict] = []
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

    def _color(self, spec: dict, color: str | Sequence[str | None] | None, fallback=None) -> None:
        if color is None or isinstance(color, str):
            value = str(color or Color.BLUE)
            if value not in self.colors:
                self.colors.append(value)
            spec["color"] = self.colors.index(value)
            return
        if fallback is not None:
            self._color(spec, fallback)
        key = f"color_{len(self.series)}"
        while key in self.series or key == spec.get("key"):
            key += "_"
        indices = []
        for value in self.align(color):
            if value is None:
                indices.append(None)
            elif isinstance(value, str):
                if value not in self._palette_index:
                    self._palette_index[value] = len(self.palette)
                    self.palette.append(str(value))
                indices.append(self._palette_index[value])
            else:
                raise TypeError("逐点颜色必须为字符串或 None")
        self.series[key] = indices
        spec["paletteBy"] = key

    def _plot(self, kind: str, values: list, name: str, color, *, key=None, width=None, fallback=None, **attrs) -> PlotRef:
        title = name
        name = name or key or ""
        if not name or name in self.refs:
            raise ValueError(f"图层名称为空或重复: {name}")
        if any(v is not None and (type(v) not in (int, float) or not isfinite(v)) for v in values):
            raise ValueError(f"{name}: 需要有限数值或 None")
        if width is not None:
            if not isfinite(width) or width < 0:
                raise ValueError("线宽应为非负有限数值")
            attrs["width"] = width
        if key is None:
            key = "signal" if kind == "markers" and "signal" not in self.series else f"plot_{len(self.plots)}"
        if not isinstance(key, str) or not key.strip() or key in self.series:
            raise ValueError(f"图层 key 为空或重复: {key}")
        spec = dict(key=key, title=title, kind=kind, **attrs)
        self._color(spec, color, fallback)
        self.plots.append(spec)
        self.series[key] = values
        self.refs[name] = PlotRef(name)
        return self.refs[name]

    def line(self, values, name: str, *, color=None, key=None, width=None, opacity=None, fallback=None) -> PlotRef:
        if opacity is not None and not 0 <= opacity <= 1:
            raise ValueError("线条透明度应在 [0, 1] 内")
        attrs = {} if opacity is None else {"opacity": opacity}
        return self._plot("line", self.align(values), name, color, key=key, width=width, fallback=fallback, **attrs)

    def dots(self, values, name: str, *, color=None, key=None, width=None, fallback=None) -> PlotRef:
        return self._plot("dots", self.align(values), name, color, key=key, width=width, fallback=fallback)

    def area(self, values, name: str, *, color=None, key=None, opacity=1.0) -> PlotRef:
        if not 0 <= opacity <= 1:
            raise ValueError("面积透明度应在 [0, 1] 内")
        return self._plot("area", self.align(values), name, color, key=key, opacity=opacity)

    def level(self, price: float, title: str = "") -> None:
        if not isfinite(price):
            raise ValueError("水平线价格必须为有限数值")
        self.levels.append(price)
        if title:
            self.level_looks.append(dict(price=price, title=title, lineStyle="solid"))

    def histogram(self, values, name: str, *, color=None, key=None, width=None, fallback=None) -> PlotRef:
        return self._plot("histogram", self.align(values), name, color, key=key, width=width, fallback=fallback)

    def bar_color(self, colors, name: str, *, key=None, fallback=None) -> PlotRef:
        colors = self.align(colors)
        mask = [1.0 if c is not None else None for c in colors]
        return self._plot("barColor", mask, name, colors, key=key, fallback=fallback)

    def marker(self, signal, name: str, *, shape: Shape = Shape.DOT,
               position: Position = Position.BELOW_BAR, color=None, key=None, width=None,
               at=None, text=None, text_color=None, fallback=None) -> PlotRef:
        flags = self.align(signal)
        if any(x is not None and type(x) is not bool for x in flags):
            raise TypeError("marker 需要布尔序列")
        anchors: Any = self.bars.close
        if at is not None:
            anchors = [at] * len(flags) if type(at) in (int, float) else self.align(at)
        elif position in (Position.BELOW_BAR, Position.BOTTOM):
            anchors = self.bars.low
        elif position in (Position.ABOVE_BAR, Position.TOP):
            anchors = self.bars.high
        values = [price if flag else None for flag, price in zip(flags, anchors)]
        attrs = dict(shape=shape.value, position=position.value)
        if shape in (Shape.LABEL_UP, Shape.LABEL_DOWN):
            attrs["text"] = name if text is None else text
        if text_color is not None:
            attrs["textColor"] = text_color
        return self._plot("markers", values, name, color, key=key, width=width, fallback=fallback, **attrs)

    def fill(self, upper: PlotRef, lower: PlotRef, *, color, opacity: float = 1.0, fallback=None) -> None:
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
        self._color(spec, color, fallback)
        self.fills.append(spec)


class Drawings:
    def __init__(self, items: list[dict]):
        self.items = items

    def label(self, time, price, text, *, color, position="above", size=10) -> None:
        self.items.append(dict(kind="label", at=dict(time=time, value=price), text=text,
                               style="text", textColor=color, position=position, size=size))

    def line(self, start, y1, end, y2, *, color, width: float = 1, style="solid", extend="none") -> None:
        self.items.append({"kind": "line", "from": dict(time=start, value=y1),
                           "to": dict(time=end, value=y2), "color": color, "width": width,
                           "extend": extend, "lineStyle": style})

    def box(self, start, top, end, bottom, *, color, fill=None, width: float = 1, style=None, extend="none") -> None:
        item = {"kind": "box", "from": dict(time=start, value=top), "to": dict(time=end, value=bottom),
                "color": color, "fill": fill or color, "width": width, "extend": extend}
        if style is not None:
            item["lineStyle"] = style
        self.items.append(item)

    def table(self, headers, rows, *, position="top-right", background="#1e1e1ecc",
              frame="#616161", border="#424242") -> None:
        if not headers or any(len(row) != len(headers) for row in rows):
            raise ValueError("表格需要非空表头且每行列数一致")
        cells = []
        for r, row in enumerate([headers, *rows]):
            for c, text in enumerate(row):
                cell = dict(column=c, row=r, text=text, textColor="#e0e0e0")
                if r == 0:
                    cell.update(textColor="#ffffff", color="#424242")
                cells.append(cell)
        self.items.append(dict(kind="table", position=position, columns=len(headers), rows=len(rows)+1,
                               cells=cells, background=background, frameColor=frame, borderColor=border))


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
    style: dict[str, Any] = dict(colors=output.colors)
    if any("width" in layer or "paletteBy" in layer for layer in output.plots):
        style.update(lineWidths=[layer.get("width", 1) for layer in output.plots], opacity=1)
    meta = info["meta"]
    meta.update(plots=output.plots, style=style, fills=output.fills)
    if output.levels:
        meta.update(levels=output.levels, levelLooks=output.level_looks)
    if not desc.overlay and (0 in output.levels or any(p["kind"] == "histogram" for p in output.plots)):
        meta["scale"] = {"zero": True}
    return output
