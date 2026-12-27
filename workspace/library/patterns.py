"""Closed-bar breakouts, shared by chart, study and strategy."""

from hivelogic import Bars, BoolSeries, FloatSeries, Result
from hivelogic.ta import highest


def prior_high(bars: Bars, period: int = 3) -> FloatSeries:
    if type(period) is not int or period < 1:
        raise ValueError("period must be a positive integer")
    return highest(bars.high, period).shift(1)


def valid_breakout(bars: Bars, period: int = 3) -> BoolSeries:
    return bars.close > prior_high(bars, period)


class Breakout(Result):
    resistance: FloatSeries
    signal: BoolSeries


def breakout_details(bars: Bars, period: int = 3) -> Breakout:
    return Breakout(
        resistance=prior_high(bars, period),
        signal=valid_breakout(bars, period),
    )

def breakout_test(bars: Bars, period: int = 3) -> Breakout:
    return Breakout(
        resistance=prior_high(bars, period),
        signal=valid_breakout(bars, period),
    )
