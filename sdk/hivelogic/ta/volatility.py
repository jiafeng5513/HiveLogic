"""Volatility / range primitives."""

from __future__ import annotations

from collections.abc import Sequence
from math import sqrt

from hivelogic.ta._util import as_float_list, empty_like
from hivelogic.ta.moving_averages import rma


def stdev(values: Sequence[float | int | None], period: int) -> list[float | None]:
    """Population stdev over the last `period` finite samples (ddof=0)."""
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if n == 0 or period < 1:
        return out

    window: list[float] = []
    for i, x in enumerate(xs):
        if x is None:
            window = []
            continue
        window.append(x)
        if len(window) > period:
            window = window[-period:]
        if len(window) == period:
            mean = sum(window) / period
            var = sum((v - mean) ** 2 for v in window) / period
            out[i] = sqrt(var)
    return out


def true_range(
    high: Sequence[float | int | None],
    low: Sequence[float | int | None],
    close: Sequence[float | int | None],
) -> list[float | None]:
    """True range; first bar uses high-low only when prior close is missing."""
    hs = as_float_list(high)
    ls = as_float_list(low)
    cs = as_float_list(close)
    n = min(len(hs), len(ls), len(cs))
    out = empty_like(n)
    prev_close: float | None = None
    for i in range(n):
        h, l, c = hs[i], ls[i], cs[i]
        if h is None or l is None:
            out[i] = None
            prev_close = c if c is not None else prev_close
            continue
        ranges = [h - l]
        if prev_close is not None:
            ranges.append(abs(h - prev_close))
            ranges.append(abs(l - prev_close))
        out[i] = max(ranges)
        if c is not None:
            prev_close = c
    return out


def atr(
    high: Sequence[float | int | None],
    low: Sequence[float | int | None],
    close: Sequence[float | int | None],
    period: int,
) -> list[float | None]:
    """Average True Range: ``rma(true_range(...), period)`` with SMA seed (``ta.atr``)."""
    return rma(true_range(high, low, close), period, seed="sma")
