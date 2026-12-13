"""Moving average primitives (SMA / EMA / RMA)."""

from __future__ import annotations

from collections.abc import Sequence

from hivelogic.ta._util import as_float_list, empty_like


def sma(values: Sequence[float | int | None], period: int) -> list[float | None]:
    """Simple moving average; warm-up is None until `period` contiguous finite samples."""
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if n == 0 or period < 1:
        return out

    for i in range(n):
        if i < period - 1:
            continue
        window_ok = True
        total = 0.0
        for j in range(i - period + 1, i + 1):
            v = xs[j]
            if v is None:
                window_ok = False
                break
            total += float(v)
        if window_ok:
            out[i] = total / period
    return out


def ema(values: Sequence[float | int | None], period: int) -> list[float | None]:
    """
    EMA with SMA seed over the first `period` bars (TradingView-style).

    On a dense float series (typical OHLC closes) this matches the historical
    Vegas `_ema` implementation.
    """
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if n == 0 or period < 1 or n < period:
        return out

    leading = xs[:period]
    if all(v is not None for v in leading):
        seed = sum(float(v) for v in leading) / period  # type: ignore[arg-type]
        out[period - 1] = seed
        k = 2.0 / (period + 1)
        prev = seed
        for i in range(period, n):
            x = xs[i]
            if x is None:
                out[i] = None
                continue
            prev = float(x) * k + prev * (1.0 - k)
            out[i] = prev
        return out

    seed_vals: list[float] = []
    seed_end = -1
    for i, x in enumerate(xs):
        if x is None:
            seed_vals = []
            continue
        seed_vals.append(float(x))
        if len(seed_vals) == period:
            seed_end = i
            break
    if seed_end < 0:
        return out

    seed = sum(seed_vals) / period
    out[seed_end] = seed
    k = 2.0 / (period + 1)
    prev = seed
    for i in range(seed_end + 1, n):
        x = xs[i]
        if x is None:
            out[i] = None
            continue
        prev = float(x) * k + prev * (1.0 - k)
        out[i] = prev
    return out


def rma(values: Sequence[float | int | None], period: int) -> list[float | None]:
    """
    Wilder RMA (used by RSI/ATR). Seed = SMA of first `period` values; then
    prev = (prev * (period - 1) + x) / period.
    """
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if n == 0 or period < 1:
        return out

    seed_vals: list[float] = []
    seed_end = -1
    for i, x in enumerate(xs):
        if x is None:
            seed_vals = []
            continue
        seed_vals.append(float(x))
        if len(seed_vals) == period:
            seed_end = i
            break
    if seed_end < 0:
        return out

    prev = sum(seed_vals) / period
    out[seed_end] = prev
    for i in range(seed_end + 1, n):
        x = xs[i]
        if x is None:
            out[i] = None
            continue
        prev = (prev * (period - 1) + float(x)) / period
        out[i] = prev
    return out
