"""Validated, closed spot candles for the first research fixture."""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from math import isfinite
from typing import overload

from .series import Axis, FloatSeries, IntSeries

_INTERVAL_MS = {"15m": 900_000, "1h": 3_600_000}
_CHART_INTERVAL_MS = {**_INTERVAL_MS, "1m": 60_000, "5m": 300_000, "4h": 14_400_000, "1d": 86_400_000}


@dataclass(frozen=True, slots=True)
class Bar:
    time: int
    open: float
    high: float
    low: float
    close: float
    volume: float


@dataclass(frozen=True, slots=True, init=False)
class Bars:
    axis: Axis
    time: IntSeries
    open: FloatSeries
    high: FloatSeries
    low: FloatSeries
    close: FloatSeries
    volume: FloatSeries
    _rows: tuple[Bar, ...]

    def __init__(
        self,
        records: Iterable[Mapping[str, object]],
        *,
        exchange: str,
        product: str,
        symbol: str,
        timeframe: str,
        as_of_ms: int,
    ):
        self._initialize(records, exchange, product, symbol, timeframe, as_of_ms, live=False)

    def _initialize(
        self, records: Iterable[Mapping[str, object]], exchange: str, product: str,
        symbol: str, timeframe: str, as_of_ms: int, *, live: bool,
    ) -> None:
        if live:
            if product not in ("spot", "usdm", "coinm") or timeframe not in _CHART_INTERVAL_MS:
                raise ValueError("unsupported chart product or timeframe")
        elif product != "spot" or timeframe not in _INTERVAL_MS:
            raise ValueError("expected spot 15m or 1h")
        if not exchange.strip() or not symbol.strip() or type(as_of_ms) is not int:
            raise ValueError("expected exchange, symbol and integer as_of_ms")
        interval = _CHART_INTERVAL_MS[timeframe]
        rows: list[Bar] = []
        for i, row in enumerate(records):
            t = row.get("time")
            if type(t) is not int or t < 0 or t % interval:
                raise ValueError(f"row {i}: invalid UTC millisecond open time {t}")
            if rows and t != rows[-1].time + interval:
                raise ValueError(
                    f"row {i}: expected {rows[-1].time + interval}, got {t}"
                )
            if live and t > as_of_ms:
                raise ValueError(f"row {i}: future bar at {t}")
            if not live and t + interval > as_of_ms:
                raise ValueError(f"row {i}: unclosed bar at {t}")
            values = []
            for name in ("open", "high", "low", "close", "volume"):
                x = row.get(name)
                if (
                    not isinstance(x, (int, float))
                    or isinstance(x, bool)
                    or not isfinite(x)
                ):
                    raise ValueError(f"row {i}: invalid {name} at {t}")
                values.append(float(x))
            o, h, low, c, v = values
            if not (0 < low <= min(o, c) <= max(o, c) <= h and v >= 0):
                raise ValueError(f"row {i}: invalid OHLCV at {t}")
            rows.append(Bar(t, o, h, low, c, v))
        axis = Axis(exchange, product, symbol, timeframe, tuple(b.time for b in rows))
        self._bind(axis, tuple(rows))

    def _bind(self, axis: Axis, rows: tuple[Bar, ...]) -> None:
        object.__setattr__(self, "axis", axis)
        object.__setattr__(self, "_rows", rows)
        object.__setattr__(self, "time", IntSeries(axis.times, axis=axis))
        for name in ("open", "high", "low", "close", "volume"):
            column = FloatSeries((getattr(row, name) for row in rows), axis=axis)
            object.__setattr__(self, name, column)

    @property
    def symbol(self) -> str:
        return self.axis.symbol

    @property
    def exchange(self) -> str:
        return self.axis.exchange

    @property
    def product(self) -> str:
        return self.axis.product

    @property
    def timeframe(self) -> str:
        return self.axis.timeframe

    def __iter__(self) -> Iterator[Bar]:
        return iter(self._rows)

    def __len__(self) -> int:
        return len(self._rows)

    @overload
    def __getitem__(self, key: int) -> Bar: ...
    @overload
    def __getitem__(self, key: slice) -> Bars: ...

    def __getitem__(self, key: int | slice) -> Bar | Bars:
        if isinstance(key, slice):
            result = object.__new__(Bars)
            result._bind(self.axis[key], self._rows[key])
            return result
        return self._rows[key]
