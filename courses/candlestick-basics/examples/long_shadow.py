"""在已收盘的 K 线上标记外形，不判断趋势或预测后续表现。"""

from hivelogic import IndicatorContext, Inputs, Int, Position, Shape, indicator


class Params(Inputs):
    ratio = Int(2, min=1, max=10, label="下影线最少为实体的倍数")


@indicator("长下影线练习", overlay=True, lookback=1)
def calculate(ctx: IndicatorContext[Params]) -> None:
    flags = [False] * len(ctx.bars)
    for i, bar in enumerate(ctx.bars.closed):
        body = abs(bar.close - bar.open)
        lower = min(bar.open, bar.close) - bar.low
        upper = bar.high - max(bar.open, bar.close)
        flags[i] = (body > 0 and lower >= ctx.inputs.ratio * body and upper <= body)
    ctx.plot.marker(flags, "长下影", shape=Shape.DOT, position=Position.BELOW_BAR)
