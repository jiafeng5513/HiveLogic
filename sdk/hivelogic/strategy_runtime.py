"""Adapt a typed strategy to the existing closed-prefix broker, one run at a time."""
from __future__ import annotations

from inspect import signature
from math import isfinite
from typing import get_args, get_type_hints

from .authoring import Color, Market, PlotRef, StrategyContext
from .backtest import Context, Intent
from .bars import Bars
from .inputs import Inputs


class Trade:
    enter_long = staticmethod(Context.enter_long)
    exit_long = staticmethod(Context.exit_long)


class Record:
    def __init__(self, step: Context):
        self.observe = step.observe
        self.check = step.check


class StrategyLines:
    """One scalar per name per decision. No output is propagated across missing calls."""
    def __init__(self, capture: bool):
        self.capture = capture
        self.layers: dict[str, dict] = {}
        self.time = 0
        self.names: set[str] = set()

    def begin(self, time: int) -> None:
        self.time = time
        self.names.clear()

    def line(self, values: float | None, name: str, *, color: str | None = None) -> PlotRef:
        if not name or name in self.names:
            raise ValueError(f"同一根 K 线的图层名称为空或重复: {name}")
        self.names.add(name)
        if values is not None and (type(values) not in (float, int) or not isfinite(values)):
            raise ValueError(f"{name}: 策略线需要有限标量或 None")
        if self.capture:
            points = self.layers.setdefault(name, {})
            points[self.time] = (values, str(color or Color.YELLOW))
        return PlotRef(name)

    def export(self, times: list[int]) -> list[dict]:
        return [
            {"name": name, "values": [points[t][0] if t in points else None for t in times],
             "colors": [points[t][1] if t in points else None for t in times]}
            for name, points in self.layers.items()
        ]

    def histogram(self, *args, **kwargs) -> PlotRef:
        raise NotImplementedError("本阶段策略绘图仅支持 ctx.plot.line")

    def marker(self, *args, **kwargs) -> PlotRef:
        raise NotImplementedError("本阶段策略绘图仅支持 ctx.plot.line")

    def fill(self, *args, **kwargs) -> None:
        raise NotImplementedError("本阶段策略绘图仅支持 ctx.plot.line")


class StrategyDraw:
    def line(self, *args, **kwargs) -> None:
        raise NotImplementedError("本阶段策略绘图仅支持 ctx.plot.line")

    label = box = line


class StrategyRunner:
    def __init__(self, callback, bars: Bars, values: dict, lines: StrategyLines, timezone: str):
        self.callback = callback
        arg = next(iter(signature(callback).parameters))
        annotation = get_type_hints(callback)[arg]
        args = get_args(annotation)
        schema = args[0] if args else Inputs
        self.params = schema(values, script=callback.__module__)
        self.market = Market(bars.exchange, bars.product, bars.symbol, bars.timeframe, timezone)
        self.lines = lines

    def on_bar(self, ctx: Context) -> Intent | None:
        self.lines.begin(ctx.bar.time)
        return self.callback(StrategyContext(
            bars=ctx.bars, inputs=self.params, market=self.market, position=ctx.position,
            account=ctx.account, trade=Trade(), record=Record(ctx), plot=self.lines, draw=StrategyDraw(),
        ))
