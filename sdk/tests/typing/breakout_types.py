"""Pyright regression checks. A missing expected diagnostic makes its ignore fail."""

from typing import assert_type

from library.patterns import Breakout, breakout_details, valid_breakout

from hivelogic import Bars, BoolSeries, FloatSeries
from hivelogic.backtest import Context


def check(bars: Bars, ctx: Context) -> None:
    assert_type(ctx.compute(breakout_details, period=3), Breakout)
    assert_type(ctx.compute(valid_breakout), BoolSeries)
    result = breakout_details(bars)
    assert_type(result, Breakout)
    assert_type(result.signal, BoolSeries)
    assert_type(result.signal[-1], bool | None)
    assert_type(result.resistance[-1], float | None)
    assert_type(valid_breakout(bars), BoolSeries)
    assert_type(bars.close[1:], FloatSeries)
    _ = result.singal  # pyright: ignore[reportAttributeAccessIssue]
    Breakout(resistance=bars.close)  # pyright: ignore[reportCallIssue]
    Breakout(resistance=bars.close, signal=bars.high)  # pyright: ignore[reportArgumentType]
