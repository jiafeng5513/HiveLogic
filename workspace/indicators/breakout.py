"""Breakout confirmations on closed candles only."""

from hivelogic import Color, IndicatorContext, Inputs, Int, Position, Shape, indicator
from library.patterns import valid_breakout


class Params(Inputs):
    period = Int(3, min=1, max=100, label="突破周期")

@indicator("收盘突破", overlay=True, lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    signal = valid_breakout(ctx.bars.closed, ctx.inputs.period)
    ctx.plot.marker(
        signal, "突破", shape=Shape.LABEL_UP,
        position=Position.BELOW_BAR, color=Color.YELLOW,
    )
