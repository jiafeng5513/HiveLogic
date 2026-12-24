"""Public authoring contracts. The execution adapters are introduced separately."""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Generic, Protocol, TypeVar

from .backtest import Account, Intent, Number, Observation, Position as Holding
from .bars import Bars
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


class IndicatorBars(Bars, ABC):
    @property
    @abstractmethod
    def closed(self) -> Bars: ...

    @property
    @abstractmethod
    def confirmed(self) -> BoolSeries: ...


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


class Draw(Protocol):
    def label(self, time: int, price: float, text: str, *, color: str) -> None: ...
    def line(self, start: int, y1: float, end: int, y2: float, *, color: str) -> None: ...
    def box(self, start: int, top: float, end: int, bottom: float, *, color: str) -> None: ...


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
    plot: Plot[FloatSeries | IntSeries | Sequence[float | None],
               BoolSeries | Sequence[bool | None], str | Sequence[str | None]]
    draw: Draw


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


def indicator(name: str, *, overlay: bool = True, lookback: int | Int = 0):
    """The preflight reader extracts the declaration directly from source."""
    def decorate(fn: Callable[[IndicatorContext[P]], None]) -> Callable[[IndicatorContext[P]], None]:
        return fn
    return decorate


def strategy(name: str, *, warmup: int | Int = 0):
    def decorate(fn: Callable[[StrategyContext[P]], Intent | None]) -> Callable[[StrategyContext[P]], Intent | None]:
        return fn
    return decorate
