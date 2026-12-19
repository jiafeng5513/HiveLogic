"""Rolling window primitives."""

from __future__ import annotations

from collections.abc import Sequence
from typing import overload

from hivelogic.series import FloatSeries

from hivelogic.ta._util import as_float_list, empty_like


@overload
def highest(values: FloatSeries, period: int) -> FloatSeries: ...
@overload
def highest(values: Sequence[float | int | None], period: int) -> list[float | None]: ...


def highest(values: FloatSeries | Sequence[float | int | None], period: int) -> FloatSeries | list[float | None]:
    if isinstance(values, FloatSeries):
        return FloatSeries(highest(list(values), period), axis=values.axis)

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
            out[i] = max(window)
    return out


def lowest(values: Sequence[float | int | None], period: int) -> list[float | None]:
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
            out[i] = min(window)
    return out


def change(values: Sequence[float | int | None], length: int = 1) -> list[float | None]:
    """x[i] - x[i - length]; None when either side missing."""
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if length < 1:
        return out
    for i in range(n):
        j = i - length
        if j < 0 or xs[i] is None or xs[j] is None:
            continue
        out[i] = xs[i] - xs[j]  # type: ignore[operator]
    return out


def linreg(
    values: Sequence[float | int | None],
    period: int,
    offset: int = 0,
) -> list[float | None]:
    """
    Linear regression value of the last ``period`` bars, evaluated at ``offset``.

    Matches TradingView ``ta.linreg``: ``offset=0`` is the fitted value on the
    current (rightmost) bar of the window. Warm-up is None until the window is
    full of finite samples.
    """
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if n == 0 or period < 1:
        return out

    # Precompute sums over x = 0..period-1 for the denominator / mean x.
    sum_x = period * (period - 1) / 2.0
    sum_x2 = (period - 1) * period * (2 * period - 1) / 6.0
    denom = period * sum_x2 - sum_x * sum_x
    if denom == 0:
        return out

    for i in range(period - 1, n):
        window_ok = True
        sum_y = 0.0
        sum_xy = 0.0
        for k in range(period):
            v = xs[i - period + 1 + k]
            if v is None:
                window_ok = False
                break
            y = float(v)
            sum_y += y
            sum_xy += k * y
        if not window_ok:
            continue
        slope = (period * sum_xy - sum_x * sum_y) / denom
        intercept = (sum_y - slope * sum_x) / period
        out[i] = intercept + slope * (period - 1 - offset)
    return out


def pivothigh(
    values: Sequence[float | int | None],
    left: int,
    right: int,
) -> list[float | None]:
    """
    Pivot high written on the pivot bar (not the right-confirmation bar).

    At confirmation index ``i``, if ``values[i - right]`` is strictly greater
    than every neighbour in ``[i - right - left, i]``, the value is placed at
    ``i - right``.
    """
    return _pivot(values, left, right, high=True)


def pivotlow(
    values: Sequence[float | int | None],
    left: int,
    right: int,
) -> list[float | None]:
    """Pivot low written on the pivot bar (not the right-confirmation bar)."""
    return _pivot(values, left, right, high=False)


def _pivot(
    values: Sequence[float | int | None],
    left: int,
    right: int,
    *,
    high: bool,
) -> list[float | None]:
    xs = as_float_list(values)
    n = len(xs)
    out = empty_like(n)
    if left < 0 or right < 0 or n == 0:
        return out
    for i in range(left + right, n):
        pivot_i = i - right
        center = xs[pivot_i]
        if center is None:
            continue
        ok = True
        for j in range(pivot_i - left, i + 1):
            if j == pivot_i:
                continue
            neighbour = xs[j]
            if neighbour is None:
                ok = False
                break
            if high:
                if neighbour >= center:
                    ok = False
                    break
            else:
                if neighbour <= center:
                    ok = False
                    break
        if ok:
            out[pivot_i] = float(center)
    return out
