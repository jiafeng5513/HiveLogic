"""Rolling window primitives."""

from __future__ import annotations

from collections.abc import Sequence

from hivelogic.ta._util import as_float_list, empty_like


def highest(values: Sequence[float | int | None], period: int) -> list[float | None]:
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
