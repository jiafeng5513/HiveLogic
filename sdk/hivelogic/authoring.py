"""Public authoring contracts. The execution adapters are introduced separately."""
from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Literal, Generic, Protocol, TypeVar

from .backtest import Account, Intent, Number, Observation, Position as Holding
from .bars import Bars, _CHART_INTERVAL_MS
from .inputs import Inputs, Int
from .series import BoolSeries, FloatSeries, IntSeries


class Shape(StrEnum):
    DOT = "dot"
    TRIANGLE_UP = "triangleUp"
    TRIANGLE_DOWN = "triangleDown"
    ARROW_UP = "arrowUp"
    ARROW_DOWN = "arrowDown"
    SQUARE = "square"
    DIAMOND = "diamond"
    CROSS = "cross"
    X_CROSS = "xCross"
    LABEL_UP = "labelUp"
    LABEL_DOWN = "labelDown"


class Position(StrEnum):
    VALUE = "value"
    ABOVE_BAR = "aboveBar"
    BELOW_BAR = "belowBar"
    TOP = "top"
    BOTTOM = "bottom"


class Color(StrEnum):
    YELLOW = "#e5ac43"
    GREEN = "#26a69a"
    RED = "#ef5350"
    BLUE = "#2196f3"


@dataclass(frozen=True)
class Market:
    exchange: str
    product: str
    symbol: str
    timeframe: str
    timezone: str


class IndicatorBars(Bars):
    """Visible candles including at most one live tip. Slices retain their UTC axis."""
    __slots__ = ("_cutoff",)
    _cutoff: int

    def __init__(self, records: Sequence[Mapping[str, object]], *, market: Market, as_of_ms: int):
        self._initialize(records, market.exchange, market.product, market.symbol,
                         market.timeframe, as_of_ms, live=True)
        object.__setattr__(self, "_cutoff", as_of_ms - _CHART_INTERVAL_MS[self.timeframe])

    @property
    def closed(self) -> Bars:
        return self[:-1] if len(self) and self[-1].time > self._cutoff else self[:]

    @property
    def confirmed(self) -> BoolSeries:
        return BoolSeries((t <= self._cutoff for t in self.axis.times), axis=self.axis)


@dataclass(frozen=True)
class PlotRef:
    name: str


V = TypeVar("V", contravariant=True)
C = TypeVar("C", contravariant=True)
S = TypeVar("S", contravariant=True)
P = TypeVar("P", bound=Inputs)


class Plot(Protocol[V, S, C]):
    def line(self, values: V, name: str, *, color: C | None = None) -> PlotRef: ...
    def histogram(self, values: V, name: str, *, color: C | None = None) -> PlotRef: ...
    def marker(self, signal: S, name: str, *, shape: Shape = Shape.DOT,
               position: Position = Position.BELOW_BAR, color: C | None = None) -> PlotRef: ...
    def fill(self, upper: PlotRef, lower: PlotRef, *, color: C, opacity: float = 1.0) -> None: ...


PlotValues = FloatSeries | IntSeries | Sequence[float | None]
PlotColors = str | Sequence[str | None]


class IndicatorPlot(Protocol):
    def line(self, values: PlotValues, name: str, *, color: PlotColors | None = None,
             key: str | None = None, width: float | None = None, opacity: float | None = None,
             fallback: str | None = None) -> PlotRef: ...
    def dots(self, values: PlotValues, name: str, *, color: PlotColors | None = None,
             key: str | None = None, width: float | None = None, fallback: str | None = None) -> PlotRef: ...
    def area(self, values: PlotValues, name: str, *, color: PlotColors | None = None,
             key: str | None = None, opacity: float = 1.0) -> PlotRef: ...
    def histogram(self, values: PlotValues, name: str, *, color: PlotColors | None = None,
                  key: str | None = None, width: float | None = None, fallback: str | None = None) -> PlotRef: ...
    def level(self, price: float, title: str = "") -> None: ...
    def marker(self, signal: BoolSeries | Sequence[bool | None], name: str, *,
               shape: Shape = Shape.DOT, position: Position = Position.BELOW_BAR,
               color: PlotColors | None = None, key: str | None = None, width: float | None = None,
               at: PlotValues | float | None = None, text: str | None = None,
               text_color: str | None = None, fallback: str | None = None) -> PlotRef: ...
    def fill(self, upper: PlotRef, lower: PlotRef, *, color: PlotColors, opacity: float = 1.0,
             fallback: str | None = None) -> None: ...
    def bar_color(self, colors: Sequence[str | None], name: str, *, key: str | None = None,
                  fallback: str | None = None) -> PlotRef: ...


Extend = Literal["none", "left", "right", "both"]
LineStyle = Literal["solid", "dashed", "dotted"]


class Draw(Protocol):
    def label(self, time: int, price: float, text: str, *, color: str,
              position: Literal["above", "below", "left", "right"] = "above", size: int = 10) -> None: ...
    def line(self, start: int, y1: float, end: int, y2: float, *, color: str, width: float = 1,
             style: LineStyle = "solid", extend: Extend = "none") -> None: ...
    def box(self, start: int, top: float, end: int, bottom: float, *, color: str, fill: str | None = None,
            width: float = 1, style: LineStyle | None = None, extend: Extend = "none") -> None: ...


class IndicatorDraw(Draw, Protocol):
    def table(self, headers: Sequence[str], rows: Sequence[Sequence[str]], *,
              position: Literal["top-right", "top-left", "bottom-right", "bottom-left"] = "top-right",
              background: str = "#1e1e1ecc", frame: str = "#616161", border: str = "#424242") -> None: ...


class Trade(Protocol):
    def enter_long(self, *, reason: str = "", percent: Number | None = None,
                   quantity: Number | None = None) -> Intent: ...
    def exit_long(self, *, reason: str = "") -> Intent: ...


class Record(Protocol):
    def observe(self, /, **values: Observation) -> None: ...
    def check(self, /, **conditions: bool | None) -> None: ...


@dataclass(frozen=True)
class IndicatorContext(Generic[P]):
    bars: IndicatorBars
    inputs: P
    market: Market
    plot: IndicatorPlot
    draw: IndicatorDraw


@dataclass(frozen=True)
class StrategyContext(Generic[P]):
    bars: Bars
    inputs: P
    market: Market
    plot: Plot[float | None, bool | None, str]
    draw: Draw
    position: Holding
    account: Account
    trade: Trade
    record: Record


def indicator(name: str, *, overlay: bool = True, lookback: int | Int | tuple[int | Int, ...] = 0,
              id: str | None = None, short_name: str | None = None):
    """The preflight reader extracts the declaration directly from source."""
    def decorate(fn: Callable[[IndicatorContext[P]], None]) -> Callable[[IndicatorContext[P]], None]:
        return fn
    return decorate


def strategy(name: str, *, warmup: int | Int = 0):
    def decorate(fn: Callable[[StrategyContext[P]], Intent | None]) -> Callable[[StrategyContext[P]], Intent | None]:
        setattr(fn, "__hivelogic_strategy__", True)
        return fn
    return decorate
