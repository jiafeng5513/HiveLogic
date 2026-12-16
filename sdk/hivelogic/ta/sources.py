"""OHLC composite price sources (TradingView hl2 / hlc3 / ohlc4)."""

from __future__ import annotations

from collections.abc import Sequence

from hivelogic.ta._util import as_float_list, empty_like


def hl2(
    high: Sequence[float | int | None],
    low: Sequence[float | int | None],
) -> list[float | None]:
    """(high + low) / 2."""
    hs = as_float_list(high)
    ls = as_float_list(low)
    n = min(len(hs), len(ls))
    out = empty_like(n)
    for i in range(n):
        h, l = hs[i], ls[i]
        if h is None or l is None:
            continue
        out[i] = (h + l) / 2.0
    return out


def hlc3(
    high: Sequence[float | int | None],
    low: Sequence[float | int | None],
    close: Sequence[float | int | None],
) -> list[float | None]:
    """(high + low + close) / 3."""
    hs = as_float_list(high)
    ls = as_float_list(low)
    cs = as_float_list(close)
    n = min(len(hs), len(ls), len(cs))
    out = empty_like(n)
    for i in range(n):
        h, l, c = hs[i], ls[i], cs[i]
        if h is None or l is None or c is None:
            continue
        out[i] = (h + l + c) / 3.0
    return out


def ohlc4(
    open_: Sequence[float | int | None],
    high: Sequence[float | int | None],
    low: Sequence[float | int | None],
    close: Sequence[float | int | None],
) -> list[float | None]:
    """(open + high + low + close) / 4."""
    os = as_float_list(open_)
    hs = as_float_list(high)
    ls = as_float_list(low)
    cs = as_float_list(close)
    n = min(len(os), len(hs), len(ls), len(cs))
    out = empty_like(n)
    for i in range(n):
        o, h, l, c = os[i], hs[i], ls[i], cs[i]
        if o is None or h is None or l is None or c is None:
            continue
        out[i] = (o + h + l + c) / 4.0
    return out
