"""Series cross helpers (TradingView-style)."""

from __future__ import annotations

from collections.abc import Sequence

from hivelogic.ta._util import as_float_list


def crossover(
    a: Sequence[float | int | None],
    b: Sequence[float | int | None],
) -> list[bool | None]:
    """True when ``a`` crosses above ``b`` on this bar (``a[1] <= b[1]`` and ``a > b``)."""
    return _cross_dir(a, b, up=True)


def crossunder(
    a: Sequence[float | int | None],
    b: Sequence[float | int | None],
) -> list[bool | None]:
    """True when ``a`` crosses below ``b`` on this bar (``a[1] >= b[1]`` and ``a < b``)."""
    return _cross_dir(a, b, up=False)


def cross(
    a: Sequence[float | int | None],
    b: Sequence[float | int | None],
) -> list[bool | None]:
    """True when ``a`` and ``b`` cross either way on this bar."""
    xs = as_float_list(a)
    ys = as_float_list(b)
    n = min(len(xs), len(ys))
    out: list[bool | None] = [None] * n
    for i in range(1, n):
        a0, b0 = xs[i - 1], ys[i - 1]
        a1, b1 = xs[i], ys[i]
        if a0 is None or b0 is None or a1 is None or b1 is None:
            continue
        out[i] = (a0 <= b0 and a1 > b1) or (a0 >= b0 and a1 < b1)
    return out


def _cross_dir(
    a: Sequence[float | int | None],
    b: Sequence[float | int | None],
    *,
    up: bool,
) -> list[bool | None]:
    xs = as_float_list(a)
    ys = as_float_list(b)
    n = min(len(xs), len(ys))
    out: list[bool | None] = [None] * n
    for i in range(1, n):
        a0, b0 = xs[i - 1], ys[i - 1]
        a1, b1 = xs[i], ys[i]
        if a0 is None or b0 is None or a1 is None or b1 is None:
            continue
        if up:
            out[i] = a0 <= b0 and a1 > b1
        else:
            out[i] = a0 >= b0 and a1 < b1
    return out
